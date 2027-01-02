package com.localdatatool.toolbox.capture;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * 悬浮面板的纯逻辑（数值口径见 docs/手机悬浮窗-面板规格.md）。
 */
public class NearbyOverlayModelTest {

    private static JSONObject payload(String panels) throws Exception {
        JSONObject json = new JSONObject();
        json.put("visible", true);
        json.put("capturing", true);
        json.put("hasKey", true);
        json.put("scene", 10003);
        json.put("self", new JSONObject().put("x", 307500).put("y", 410000));
        json.put("total", 5);
        json.put("rareTotal", 2);
        json.put("pets", pets(5));
        if (panels != null) json.put("panels", new JSONObject(panels));
        return json;
    }

    private static JSONArray pets(int count) throws Exception {
        JSONArray pets = new JSONArray();
        for (int index = 0; index < count; index++) {
            pets.put(new JSONObject()
                .put("key", "p" + index)
                .put("name", "精灵" + index)
                .put("level", 30 + index)
                .put("kinds", new JSONArray())
                .put("rare", index < 2)
                .put("alert", index == 0)
                .put("distanceM", 10 + index)
                .put("bearingLabel", "东北")
                .put("x", 307500 + index * 100)
                .put("y", 410000));
        }
        return pets;
    }

    @Test public void missingPanelsFallsBackToBothOn() throws Exception {
        NearbyOverlayModel model = NearbyOverlayModel.parse(payload(null));
        assertNotNull(model);
        assertTrue(model.battle);
        assertTrue(model.nearby);
    }

    @Test public void nonBooleanPanelFallsBackToOn() throws Exception {
        NearbyOverlayModel model = NearbyOverlayModel.parse(
            payload("{\"battle\":\"no\",\"nearby\":0}"));
        assertTrue(model.battle);
        assertTrue(model.nearby);
    }

    @Test public void bothPanelsOffFallsBackToBothOn() throws Exception {
        NearbyOverlayModel model = NearbyOverlayModel.parse(
            payload("{\"battle\":false,\"nearby\":false}"));
        assertTrue(model.battle);
        assertTrue(model.nearby);
    }

    @Test public void singlePanelConfigurationIsKept() throws Exception {
        NearbyOverlayModel battleOnly = NearbyOverlayModel.parse(
            payload("{\"battle\":true,\"nearby\":false}"));
        assertTrue(battleOnly.battle);
        assertFalse(battleOnly.nearby);

        NearbyOverlayModel nearbyOnly = NearbyOverlayModel.parse(
            payload("{\"battle\":false,\"nearby\":true}"));
        assertFalse(nearbyOnly.battle);
        assertTrue(nearbyOnly.nearby);
    }

    /**
     * AC-51（2026-11-29 用户实机反馈「我选择战斗，悬浮窗还是把跑图的小地图展示出来了」）：
     * 只有战斗时地图不画，面板高度只剩命中区。
     */
    @Test public void battleOnlyPanelDrawsNoMap() throws Exception {
        NearbyOverlayModel model = NearbyOverlayModel.parse(
            payload("{\"battle\":true,\"nearby\":false}"));
        assertTrue(model.battle);
        assertFalse(model.nearby);
        // 附近块关掉：哪怕网页给了坐标也不画地图
        assertFalse(NearbyOverlayModel.mapVisible(model.nearby, true));
        assertFalse(NearbyOverlayModel.mapVisible(model.nearby, false));
        // 附近块开着且有坐标才画
        assertTrue(NearbyOverlayModel.mapVisible(true, true));
        assertFalse(NearbyOverlayModel.mapVisible(true, false));
        // 面板高度 = 命中区，不再为标题行 / 地图 / 列表 / 脚注留位置
        assertEquals(NearbyOverlayModel.HIT_HEIGHT, NearbyOverlayModel.panelHeight(
            model.battle, true, model.nearby, model.shownRows(),
            NearbyOverlayModel.mapVisible(model.nearby, true), 0));
        assertEquals(NearbyOverlayModel.HIT_EMPTY_HEIGHT, NearbyOverlayModel.panelHeight(
            model.battle, false, model.nearby, 0,
            NearbyOverlayModel.mapVisible(model.nearby, true), 0));
    }

    @Test public void listKeepsMaxRowsAndReportsHiddenTotal() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":true}");
        json.put("pets", pets(NearbyOverlayModel.MAX_ROWS + 6));
        json.put("total", NearbyOverlayModel.MAX_ROWS + 6);
        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertEquals(NearbyOverlayModel.MAX_ROWS, model.pets.size());
        assertEquals(NearbyOverlayModel.MAX_ROWS, model.shownRows());
        assertEquals(6, model.hiddenCount());
        assertEquals("还有 6 只未显示", model.footText());
        assertEquals("附近 " + (NearbyOverlayModel.MAX_ROWS + 6) + " · 稀有 2", model.titleText());
    }

    @Test public void mapPetsCarryAllNearbyWhileListKeepsFiltered() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":true}");
        JSONArray list = new JSONArray();
        list.put(new JSONObject().put("key", "hit").put("name", "命中").put("x", 1).put("y", 2));
        JSONArray map = new JSONArray();
        map.put(new JSONObject().put("key", "hit").put("name", "命中").put("x", 1).put("y", 2));
        map.put(new JSONObject().put("key", "plain").put("name", "普通").put("x", 3).put("y", 4));
        json.put("pets", list);
        json.put("mapPets", map);
        json.put("total", 1);

        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertEquals(1, model.pets.size());
        assertEquals(2, model.mapPets.size());
        assertEquals("plain", model.mapPets.get(1).key);

        // 旧网页只给 pets：地图退回 pets，不空图
        json.remove("mapPets");
        NearbyOverlayModel legacy = NearbyOverlayModel.parse(json);
        assertEquals(1, legacy.mapPets.size());
        assertEquals("hit", legacy.mapPets.get(0).key);
    }

    @Test public void listBodyHeightClampsToMap() {
        // 有地图时列表可视区固定等于地图高度
        assertEquals(NearbyOverlayModel.MAP_SIZE, NearbyOverlayModel.bodyHeight(5, true));
        assertEquals(NearbyOverlayModel.MAP_SIZE, NearbyOverlayModel.bodyHeight(24, true));
        // 无地图时按行数算，超过地图高度就封顶（框内滑动）
        assertEquals(NearbyOverlayModel.listHeight(2), NearbyOverlayModel.bodyHeight(2, false));
        assertEquals(NearbyOverlayModel.MAP_SIZE, NearbyOverlayModel.bodyHeight(20, false));
        assertEquals(NearbyOverlayModel.EMPTY_BODY_HEIGHT, NearbyOverlayModel.bodyHeight(0, false));
    }

    @Test public void listShowsExactlyThreeRows() {
        // 行高 28 + 行距 3：3 行正好 90 = 地图高度，第 4 行要滑动
        assertEquals(NearbyOverlayModel.MAP_SIZE, NearbyOverlayModel.listHeight(3));
        assertEquals(NearbyOverlayModel.MAP_SIZE, NearbyOverlayModel.bodyHeight(3, true));
        assertTrue(NearbyOverlayModel.listHeight(4) > NearbyOverlayModel.MAP_SIZE);
    }

    @Test public void pausedKeepsDataAndReservesStatusLine() throws Exception {
        JSONObject json = payload("{\"battle\":false,\"nearby\":true}");
        json.put("paused", true);
        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertTrue("停更时数据必须保留", model.paused);
        assertEquals(5, model.total);
        assertEquals(5, model.pets.size());
        assertEquals("已暂停 · 采集未在刷新", NearbyOverlayModel.STATUS_PAUSED);
        // 即使没有「还有 N 只」，也要按有脚注预留高度，状态行不能压在列表上
        assertEquals(NearbyOverlayModel.BODY_TOP_GAP + NearbyOverlayModel.MAP_SIZE
                + NearbyOverlayModel.FOOT_ROW_GAP,
            NearbyOverlayModel.panelHeight(false, false, true, 5, true, 0, true));
        // 旧网页没有 paused 字段：行为不变
        JSONObject legacy = payload("{\"battle\":false,\"nearby\":true}");
        assertFalse(NearbyOverlayModel.parse(legacy).paused);
        assertEquals(NearbyOverlayModel.BODY_TOP_GAP + NearbyOverlayModel.MAP_SIZE
                + NearbyOverlayModel.FOOT_GAP,
            NearbyOverlayModel.panelHeight(false, false, true, 5, true, 0));
    }

    @Test public void missingPetFieldsDoNotBreakParsing() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":true}");
        JSONArray pets = new JSONArray();
        pets.put(new JSONObject().put("key", "only-key"));
        pets.put(new JSONObject().put("key", "null-coords")
            .put("name", "雪豆丁")
            .put("rare", true)
            .put("alert", true)
            .put("x", JSONObject.NULL)
            .put("y", JSONObject.NULL)
            .put("distanceM", JSONObject.NULL)
            .put("bearingLabel", JSONObject.NULL));
        json.put("pets", pets);
        json.put("total", 2);
        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertEquals(2, model.pets.size());
        assertEquals("", model.pets.get(0).name);
        assertNull(model.pets.get(1).x);
        assertNull(model.pets.get(1).distanceM);
    }

    @Test public void nullPayloadIsIgnored() {
        assertNull(NearbyOverlayModel.parse(null));
    }

    @Test public void panelHeightMatchesSpecTable() {
        // 有地图：列表区固定等于地图高度（90 = 3 行 × 28 + 2 × 3），行数再多也不再拉长面板
        assertEquals(NearbyOverlayModel.HIT_HEIGHT + NearbyOverlayModel.BODY_TOP_GAP
                + NearbyOverlayModel.MAP_SIZE + NearbyOverlayModel.FOOT_GAP,
            NearbyOverlayModel.panelHeight(true, true, true, 3, true, 0));
        assertEquals(NearbyOverlayModel.HIT_HEIGHT + NearbyOverlayModel.BODY_TOP_GAP
                + NearbyOverlayModel.MAP_SIZE + NearbyOverlayModel.FOOT_ROW_GAP,
            NearbyOverlayModel.panelHeight(true, true, true, 3, true, 4));
        assertEquals(NearbyOverlayModel.HIT_HEIGHT + NearbyOverlayModel.BODY_TOP_GAP
                + NearbyOverlayModel.MAP_SIZE + NearbyOverlayModel.FOOT_ROW_GAP,
            NearbyOverlayModel.panelHeight(true, true, true, 24, true, 4));
        // 仅命中
        assertEquals(NearbyOverlayModel.HIT_HEIGHT,
            NearbyOverlayModel.panelHeight(true, true, false, 0, false, 0));
        // 命中区无数据 + 附近无精灵（实测 170 = 44 + 28 + 90 + 8）
        assertEquals(NearbyOverlayModel.HIT_EMPTY_HEIGHT + NearbyOverlayModel.BODY_TOP_GAP
                + NearbyOverlayModel.MAP_SIZE + NearbyOverlayModel.FOOT_GAP,
            NearbyOverlayModel.panelHeight(true, false, true, 0, true, 0));
        // 仅附近
        assertEquals(NearbyOverlayModel.BODY_TOP_GAP + NearbyOverlayModel.MAP_SIZE
                + NearbyOverlayModel.FOOT_GAP,
            NearbyOverlayModel.panelHeight(false, false, true, 5, true, 0));
        assertEquals(NearbyOverlayModel.BODY_TOP_GAP + NearbyOverlayModel.MAP_SIZE
                + NearbyOverlayModel.FOOT_ROW_GAP,
            NearbyOverlayModel.panelHeight(false, false, true, 8, true, 4));
        // 只有列表（无地图）：短列表按行数算，超过地图高度就封顶
        assertEquals(NearbyOverlayModel.HIT_HEIGHT + NearbyOverlayModel.BODY_TOP_GAP
                + NearbyOverlayModel.listHeight(2) + NearbyOverlayModel.FOOT_GAP,
            NearbyOverlayModel.panelHeight(true, true, true, 2, false, 0));
        assertEquals(NearbyOverlayModel.HIT_HEIGHT + NearbyOverlayModel.BODY_TOP_GAP
                + NearbyOverlayModel.MAP_SIZE + NearbyOverlayModel.FOOT_GAP,
            NearbyOverlayModel.panelHeight(true, true, true, 20, false, 0));
        // 空列表 + 无地图
        assertEquals(NearbyOverlayModel.HIT_HEIGHT + NearbyOverlayModel.BODY_TOP_GAP
                + NearbyOverlayModel.EMPTY_BODY_HEIGHT + NearbyOverlayModel.FOOT_GAP,
            NearbyOverlayModel.panelHeight(true, true, true, 0, false, 0));
    }

    @Test public void twoLineTextKeepsFieldOrder() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":true}");
        JSONArray list = new JSONArray();
        list.put(new JSONObject()
            .put("key", "k1").put("name", "雪豆丁").put("level", 37)
            .put("kinds", new JSONArray().put("high").put("colorful"))
            .put("rare", true).put("alert", true)
            .put("nature", "保守").put("gender", "母")
            .put("distanceM", 12.38).put("bearingArrow", "↗")
            .put("heightPct", 12.38).put("weightPct", 0.29)
            .put("voiceDb", 15).put("reason", "demand"));
        json.put("pets", list);
        json.put("total", 1);

        NearbyOverlayModel.Pet pet = NearbyOverlayModel.parse(json).pets.get(0);
        // 两行卡片：第一行 名称+Lv37（左）/ ↗ 12m（右）；第二行 高 · 重 · 声音（只写分贝）；只截断不四舍五入
        assertEquals("Lv37", NearbyOverlayModel.levelText(pet));
        assertEquals("↗ 12m", NearbyOverlayModel.distanceArrowText(pet));
        assertEquals("12m ↗ 37级", NearbyOverlayModel.metaTextLine1(pet));
        assertEquals("高:12.3% 重:0.2% +15dB", NearbyOverlayModel.metaTextLine2(pet));
        assertEquals(NearbyOverlayModel.RowTone.DEMAND, NearbyOverlayModel.toneOf(pet));
    }

    @Test public void missingFieldsKeepCardTextShort() throws Exception {
        JSONObject json = payload("{\"battle\":false,\"nearby\":true}");
        JSONArray list = new JSONArray();
        // 没有等级：第一行左侧只有名称
        list.put(new JSONObject().put("key", "k1").put("name", "蹦蹦种子"));
        // 没有方向时不画箭头，但距离照常显示
        list.put(new JSONObject().put("key", "k2").put("name", "雪豆丁")
            .put("distanceM", 7.6));
        json.put("pets", list);
        json.put("total", 2);

        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertEquals("", NearbyOverlayModel.levelText(model.pets.get(0)));
        assertEquals("8m", NearbyOverlayModel.distanceArrowText(model.pets.get(1)));
    }

    @Test public void voiceFallsBackToRawDbAndNeverPrintsNull() throws Exception {
        JSONObject json = payload("{\"battle\":false,\"nearby\":true}");
        JSONArray list = new JSONArray();
        list.put(new JSONObject()
            .put("key", "k1").put("name", "雪豆丁").put("level", 37)
            .put("kinds", new JSONArray()).put("rare", false).put("alert", false)
            .put("distanceM", 12.38)
            .put("voiceLabel", JSONObject.NULL).put("voiceDb", -99)
            .put("reason", JSONObject.NULL)
            .put("x", 1.0).put("y", 2.0));
        list.put(new JSONObject()
            .put("key", "k2").put("name", "蹦蹦种子").put("level", 3)
            .put("kinds", new JSONArray()).put("rare", false).put("alert", false)
            .put("distanceM", 4.0)
            .put("voiceLabel", JSONObject.NULL).put("reason", JSONObject.NULL));
        json.put("pets", list);
        json.put("total", 2);

        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        // 没有声音牌子时用原始分贝，不能把 JSON null 读成字面量 "null"
        assertEquals("-99dB", NearbyOverlayModel.metaTextLine2(model.pets.get(0)));
        // 原始数据也没有声音字段时整段省略，不输出 null / 占位符
        assertEquals("", NearbyOverlayModel.metaTextLine2(model.pets.get(1)));
        assertNull(model.pets.get(0).reason);
    }

    @Test public void rowToneFollowsPriority() throws Exception {
        assertEquals(NearbyOverlayModel.RowTone.COLORFUL, tone("colorful", "shiny", false, null));
        assertEquals(NearbyOverlayModel.RowTone.SHINY, tone("shiny", "pollution", false, null));
        assertEquals(NearbyOverlayModel.RowTone.POLLUTION, tone("pollution", null, true, null));
        assertEquals(NearbyOverlayModel.RowTone.RARE, tone(null, null, true, null));
        assertEquals(NearbyOverlayModel.RowTone.NORMAL, tone(null, null, false, null));
        assertEquals(NearbyOverlayModel.RowTone.DEMAND, tone("colorful", null, true, "demand"));
    }

    private static NearbyOverlayModel.RowTone tone(
        String first, String second, boolean rare, String reason) throws Exception {
        JSONArray kinds = new JSONArray();
        if (first != null) kinds.put(first);
        if (second != null) kinds.put(second);
        JSONObject pet = new JSONObject().put("key", "k").put("kinds", kinds).put("rare", rare);
        if (reason != null) pet.put("reason", reason);
        JSONObject json = payload("{\"battle\":true,\"nearby\":true}");
        json.put("pets", new JSONArray().put(pet));
        json.put("total", 1);
        return NearbyOverlayModel.toneOf(NearbyOverlayModel.parse(json).pets.get(0));
    }

    @Test public void percentTextTruncatesInsteadOfRounding() {
        assertEquals("12.3%", NearbyOverlayModel.pctText(12.38));
        assertEquals("0.2%", NearbyOverlayModel.pctText(0.29));
        assertEquals("100.0%", NearbyOverlayModel.pctText(100.0));
        assertEquals("—", NearbyOverlayModel.pctText(null));
    }

    @Test public void emptyAndWaitingStatesUseSpecWording() throws Exception {
        JSONObject empty = payload("{\"battle\":true,\"nearby\":true}");
        empty.put("pets", new JSONArray());
        empty.put("total", 0);
        NearbyOverlayModel emptyModel = NearbyOverlayModel.parse(empty);
        assertFalse(emptyModel.waitingLogin());
        assertEquals("0", emptyModel.orbCountText());

        JSONObject waiting = payload("{\"battle\":true,\"nearby\":true}");
        waiting.put("pets", new JSONArray());
        waiting.put("total", 0);
        waiting.put("hasKey", false);
        NearbyOverlayModel waitingModel = NearbyOverlayModel.parse(waiting);
        assertTrue(waitingModel.waitingLogin());
        assertEquals("—", waitingModel.orbCountText());
    }

    @Test public void estimatedCenterAndStaticTexts() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":true}");
        json.put("selfEstimated", true);
        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertTrue(model.selfEstimated);
        assertEquals("中心为估算", NearbyOverlayModel.ESTIMATED_BADGE);
        assertEquals("附近暂时没有精灵", NearbyOverlayModel.EMPTY_NEARBY_TITLE);
        assertEquals("进入野外后自动出现", NearbyOverlayModel.EMPTY_NEARBY_HINT);
        assertEquals("登录后显示附近精灵", NearbyOverlayModel.WAITING_LOGIN);
        assertEquals("等待进入赛季奇遇战…", NearbyOverlayModel.HIT_EMPTY_TEXT);
    }

    @Test public void selfDebugFieldsDrivePerfLogging() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":true}");
        json.put("selfSource", "odometry");
        json.put("selfAt", 1731234567890L);
        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertEquals("odometry", model.selfSource);
        assertEquals(Long.valueOf(1731234567890L), model.selfAt);
        // 地图里最近的距离（pets 默认 10m 起）
        assertEquals(10.0, model.nearestM, 1e-9);

        // 旧网页没有这两个字段：不能因此报错
        JSONObject legacy = payload("{\"battle\":true,\"nearby\":true}");
        NearbyOverlayModel old = NearbyOverlayModel.parse(legacy);
        assertNull(old.selfSource);
        assertNull(old.selfAt);
    }

    @Test public void mapCatalogComesFromSharedCalibrationJson() {
        String json = "{\"maps\":{\"10003\":{\"name\":\"卡洛西亚大陆\"},\"10007\":{}}}";
        assertEquals(new HashSet<>(Arrays.asList(10003, 10007)),
            NearbyOverlayModel.parseMapScenes(json));
        assertEquals(new HashSet<Integer>(), NearbyOverlayModel.parseMapScenes("not json"));
    }

    @Test public void battleFieldsFormatTwoRowsWithSignedDbAndS6Guards() throws Exception {
        // S6 守卫 1660 奇妙的记忆（奇异）+ 负分贝 -13 dB + 大块头 + 高/重%
        JSONObject json = payload("{\"battle\":true,\"nearby\":false}");
        json.put("alertTone", "green");
        json.put("battle", new JSONObject()
            .put("guardName", "奇妙的记忆")
            .put("name", "小翼龙")
            .put("level", 42)
            .put("gender", "母")
            .put("nature", "大胆")
            .put("heightM", 1.8)
            .put("weightKg", 82.0)
            .put("heightPct", 98.76)
            .put("weightPct", 99.12)
            .put("voiceDb", -13)
            .put("bodyKinds", new JSONArray().put("big"))
            .put("kinds", new JSONArray().put("exotic").put("big"))
            .put("hitTarget", true));

        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertNotNull(model.battleData);
        assertTrue(model.battleData.hitTarget);
        assertEquals("green", model.alertTone);

        java.util.List<NearbyOverlayModel.BattleField> fields =
            NearbyOverlayModel.battleFields(model.battleData);
        // 第一行：精灵名 + 性别 + 等级
        assertEquals("小翼龙", fields.get(0).text);
        assertEquals(1, fields.get(0).row);
        assertTrue(fields.get(0).primary);
        assertEquals("♀", fields.get(1).text);
        assertEquals(1, fields.get(1).row);
        assertEquals("42级", fields.get(2).text);
        assertEquals(1, fields.get(2).row);

        // 第二行：奇异 + 大块头 + 大胆 + -13 dB + 高 98.7% + 重 99.1%
        assertEquals("奇异", fields.get(3).text);
        assertEquals("exotic", fields.get(3).tone);
        assertEquals(2, fields.get(3).row);
        assertEquals("大块头", fields.get(4).text);
        assertEquals("body", fields.get(4).tone);
        assertEquals("大胆", fields.get(5).text);
        assertEquals("-13 dB", fields.get(6).text);
        assertEquals("高 98.7%", fields.get(7).text);
        assertEquals("body", fields.get(7).tone);
        assertEquals("重 99.1%", fields.get(8).text);
    }

    @Test public void battleFieldsSupportPollutionAndShinyGuards() throws Exception {
        // S6 守卫 1659 酸涩的记忆（污染）未现真身 + 性格未知 + 声音缺失
        JSONObject polluted = payload("{\"battle\":true,\"nearby\":false}");
        polluted.put("battle", new JSONObject()
            .put("guardName", "酸涩的记忆")
            .put("name", "")
            .put("level", 50)
            .put("gender", "公")
            .put("nature", JSONObject.NULL)
            .put("voiceDb", JSONObject.NULL)
            .put("kinds", new JSONArray().put("pollution"))
            .put("hitTarget", false));
        java.util.List<NearbyOverlayModel.BattleField> pFields =
            NearbyOverlayModel.battleFields(NearbyOverlayModel.parse(polluted).battleData);
        assertEquals("酸涩的记忆", pFields.get(0).text);
        assertEquals("♂", pFields.get(1).text);
        assertEquals("50级", pFields.get(2).text);
        assertEquals("污染", pFields.get(3).text);
        assertEquals("pollution", pFields.get(3).tone);
        assertEquals("性格 --", pFields.get(4).text);
        assertEquals("muted", pFields.get(4).tone);
        assertEquals("声音 --", pFields.get(5).text);
        assertEquals("muted", pFields.get(5).tone);

        // S6 守卫 1662 美好的记忆（异色 + 炫彩 + -98 dB）
        JSONObject shiny = payload("{\"battle\":true,\"nearby\":false}");
        shiny.put("battle", new JSONObject()
            .put("guardName", "美好的记忆")
            .put("name", "美好的记忆")
            .put("level", 35)
            .put("gender", "")
            .put("nature", "保守")
            .put("voiceDb", -98)
            .put("kinds", new JSONArray().put("shiny").put("colorful"))
            .put("hitTarget", false));
        java.util.List<NearbyOverlayModel.BattleField> sFields =
            NearbyOverlayModel.battleFields(NearbyOverlayModel.parse(shiny).battleData);
        assertEquals("异色", sFields.get(2).text);
        assertEquals("shiny", sFields.get(2).tone);
        assertEquals("炫彩", sFields.get(3).text);
        assertEquals("colorful", sFields.get(3).tone);
        assertEquals("粗嗓门", sFields.get(4).text);
        assertEquals("voice", sFields.get(4).tone);
        assertEquals("-98 dB", sFields.get(6).text);
        assertEquals("voice", sFields.get(6).tone);
    }

    @Test public void resolveAlertToneDistinguishesGreenAndRedRings() {
        assertEquals("green", NearbyOverlayModel.resolveAlertTone(true, 0, ""));
        assertEquals("green", NearbyOverlayModel.resolveAlertTone(true, 2, ""));
        assertEquals("red", NearbyOverlayModel.resolveAlertTone(false, 1, ""));
        assertEquals("red", NearbyOverlayModel.resolveAlertTone(true, 0, "red"));
        assertEquals("green", NearbyOverlayModel.resolveAlertTone(false, 0, "green"));
        assertEquals("", NearbyOverlayModel.resolveAlertTone(false, 0, ""));
    }

    @Test public void battleHudV3HeadlineBadgesAndStatValues() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":false}");
        json.put("battle", new JSONObject()
            .put("guardName", "奇妙的记忆")
            .put("name", "小翼龙")
            .put("level", 42)
            .put("gender", "母")
            .put("nature", "大胆")
            .put("heightM", 1.8)
            .put("weightKg", 82.0)
            .put("heightPct", 98.76)
            .put("weightPct", 99.12)
            .put("voiceDb", -13)
            .put("bodyKinds", new JSONArray().put("big"))
            .put("kinds", new JSONArray().put("exotic"))
            .put("hitTarget", true));
        NearbyOverlayModel.Battle battle = NearbyOverlayModel.parse(json).battleData;
        assertNotNull(battle);
        // 轻量顶栏：精灵名 · 性别 · Lv.xx（不再用「42级」粗芯片）
        assertEquals("小翼龙 · ♀ · Lv.42", NearbyOverlayModel.battleHeadline(battle));

        // 核心区①：S6 1660 奇妙守卫 → 奇异，体型 → 大块头（放大加粗的徽章带）
        List<NearbyOverlayModel.BattleBadge> badges = NearbyOverlayModel.battleBadges(battle);
        assertEquals(2, badges.size());
        assertEquals("奇异", badges.get(0).label);
        assertEquals("exotic", badges.get(0).tone);
        assertEquals("大块头", badges.get(1).label);
        assertEquals("body", badges.get(1).tone);

        // 核心区②：性格 / 高重% / 声音 dB 三个值
        assertEquals("大胆", NearbyOverlayModel.battleNatureText(battle));
        assertEquals("高98.7%\n重99.1%", NearbyOverlayModel.battleBodyLines(battle));
        // HUD v4：先数值后百分比；百分比照旧一位小数截断。
        assertEquals("1.8m (98.7%)", NearbyOverlayModel.battleHeightValue(battle));
        assertEquals("82kg (99.1%)", NearbyOverlayModel.battleWeightValue(battle));
        assertEquals("物攻↑", NearbyOverlayModel.battleNaturePlus(battle));
        assertEquals("物防↓", NearbyOverlayModel.battleNatureMinus(battle));
        assertEquals("-13 dB", NearbyOverlayModel.battleVoiceValueText(battle.voiceDb));
        assertEquals("+100 dB", NearbyOverlayModel.battleVoiceValueText(100.0));
        assertEquals("0 dB", NearbyOverlayModel.battleVoiceValueText(0.0));
        assertEquals("—", NearbyOverlayModel.battleVoiceValueText(null));
    }

    @Test public void battleHudV3HandlesMissingValuesAndS6PollutionGuard() throws Exception {
        JSONObject json = payload("{\"battle\":true,\"nearby\":false}");
        json.put("battle", new JSONObject()
            .put("guardName", "酸涩的记忆")
            .put("name", "")
            .put("level", 50)
            .put("gender", "公")
            .put("nature", JSONObject.NULL)
            .put("voiceDb", JSONObject.NULL)
            .put("kinds", new JSONArray().put("pollution"))
            .put("hitTarget", false));
        NearbyOverlayModel.Battle battle = NearbyOverlayModel.parse(json).battleData;
        assertNotNull(battle);
        assertEquals("酸涩的记忆 · ♂ · Lv.50", NearbyOverlayModel.battleHeadline(battle));
        List<NearbyOverlayModel.BattleBadge> badges = NearbyOverlayModel.battleBadges(battle);
        assertEquals(1, badges.size());
        assertEquals("污染", badges.get(0).label);
        assertEquals("pollution", badges.get(0).tone);
        assertEquals("—", NearbyOverlayModel.battleNatureText(battle));
        assertEquals("高—\n重—", NearbyOverlayModel.battleBodyLines(battle));
        assertEquals("—", NearbyOverlayModel.battleHeightValue(battle));
        assertEquals("—", NearbyOverlayModel.battleWeightValue(battle));
        assertEquals("", NearbyOverlayModel.battleNaturePlus(battle));
        assertEquals("", NearbyOverlayModel.battleNatureMinus(battle));
        assertEquals("—", NearbyOverlayModel.battleVoiceValueText(battle.voiceDb));
    }

    @Test public void battleHudV3ConvertsLegacyFieldsWithoutDroppingNegativeDb() throws Exception {
        JSONArray fields = new JSONArray()
            .put(new JSONObject().put("text", "恶魔狼").put("primary", true).put("row", 1))
            .put(new JSONObject().put("text", "♂").put("row", 1))
            .put(new JSONObject().put("text", "41级").put("row", 1))
            .put(new JSONObject().put("text", "异色").put("hot", true).put("tone", "shiny").put("row", 2))
            .put(new JSONObject().put("text", "大块头").put("hot", true).put("tone", "body").put("row", 2))
            .put(new JSONObject().put("text", "勇敢").put("row", 2))
            .put(new JSONObject().put("text", "-13dB").put("row", 2))
            .put(new JSONObject().put("text", "1.80m（45%）").put("row", 2))
            .put(new JSONObject().put("text", "82.00kg（30%）").put("row", 2));
        NearbyOverlayModel.Battle battle = NearbyOverlayModel.fromLegacyFields(fields, true);
        assertNotNull(battle);
        assertEquals("恶魔狼 · ♂ · Lv.41", NearbyOverlayModel.battleHeadline(battle));
        assertEquals("勇敢", NearbyOverlayModel.battleNatureText(battle));
        assertEquals(-13.0, battle.voiceDb, 0.001);
        assertEquals("-13 dB", NearbyOverlayModel.battleVoiceValueText(battle.voiceDb));
        assertEquals("高45%\n重30%", NearbyOverlayModel.battleBodyLines(battle));
        assertTrue(battle.hitTarget);
        List<NearbyOverlayModel.BattleBadge> badges = NearbyOverlayModel.battleBadges(battle);
        assertEquals(2, badges.size());
        assertEquals("异色", badges.get(0).label);
        assertEquals("大块头", badges.get(1).label);

        assertNull(NearbyOverlayModel.fromLegacyFields(null, false));
        assertNull(NearbyOverlayModel.fromLegacyFields(new JSONArray(), false));
    }

    @Test public void battleHeaderBadgesAllowBodyAndHighlightsMatchThresholds() throws Exception {
        // 放行特性与体型徽章，屏蔽声音徽章
        assertTrue(NearbyOverlayModel.isBattleHeaderBadgeTone("shiny"));
        assertTrue(NearbyOverlayModel.isBattleHeaderBadgeTone("exotic"));
        assertTrue(NearbyOverlayModel.isBattleHeaderBadgeTone("pollution"));
        assertTrue(NearbyOverlayModel.isBattleHeaderBadgeTone("colorful"));
        assertTrue(NearbyOverlayModel.isBattleHeaderBadgeTone("body"));
        assertFalse(NearbyOverlayModel.isBattleHeaderBadgeTone("voice"));
        assertFalse(NearbyOverlayModel.isBattleHeaderBadgeTone(""));

        // 声音极端值档位：±100 及以上为 2 档，±96..±99.9 为 1 档，其余与缺失为 0 档
        assertEquals(2, NearbyOverlayModel.battleVoiceHighlightLevel(100.0));
        assertEquals(2, NearbyOverlayModel.battleVoiceHighlightLevel(-100.0));
        assertEquals(2, NearbyOverlayModel.battleVoiceHighlightLevel(-105.0));
        assertEquals(1, NearbyOverlayModel.battleVoiceHighlightLevel(99.9));
        assertEquals(1, NearbyOverlayModel.battleVoiceHighlightLevel(96.0));
        assertEquals(1, NearbyOverlayModel.battleVoiceHighlightLevel(-96.0));
        assertEquals(0, NearbyOverlayModel.battleVoiceHighlightLevel(95.9));
        assertEquals(0, NearbyOverlayModel.battleVoiceHighlightLevel(-58.0));
        assertEquals(0, NearbyOverlayModel.battleVoiceHighlightLevel(null));
        assertEquals(0, NearbyOverlayModel.battleVoiceHighlightLevel(Double.NaN));

        // 体型高亮：bodyKinds 或 kinds 任一含 big / small 即高亮
        JSONObject bigBody = payload("{\"battle\":true,\"nearby\":false}");
        bigBody.put("battle", new JSONObject()
            .put("name", "卡拉波斯")
            .put("bodyKinds", new JSONArray().put("big"))
            .put("kinds", new JSONArray()));
        assertTrue(NearbyOverlayModel.battleHasBodyHighlight(NearbyOverlayModel.parse(bigBody).battleData));

        JSONObject smallKinds = payload("{\"battle\":true,\"nearby\":false}");
        smallKinds.put("battle", new JSONObject()
            .put("name", "蹦蹦种子")
            .put("bodyKinds", new JSONArray())
            .put("kinds", new JSONArray().put("small")));
        assertTrue(NearbyOverlayModel.battleHasBodyHighlight(NearbyOverlayModel.parse(smallKinds).battleData));

        JSONObject normalBody = payload("{\"battle\":true,\"nearby\":false}");
        normalBody.put("battle", new JSONObject()
            .put("name", "火花")
            .put("bodyKinds", new JSONArray())
            .put("kinds", new JSONArray().put("shiny")));
        assertFalse(NearbyOverlayModel.battleHasBodyHighlight(NearbyOverlayModel.parse(normalBody).battleData));
        assertFalse(NearbyOverlayModel.battleHasBodyHighlight(null));
    }

    @Test public void petBodyBadgeLabelDetectsBigAndSmall() throws Exception {
        JSONObject json = payload("{\"battle\":false,\"nearby\":true}");
        JSONArray list = new JSONArray();
        list.put(new JSONObject().put("key", "k1").put("name", "雪豆丁")
            .put("kinds", new JSONArray().put("big")));
        list.put(new JSONObject().put("key", "k2").put("name", "蹦蹦种子")
            .put("kinds", new JSONArray().put("shiny").put("small")));
        list.put(new JSONObject().put("key", "k3").put("name", "火花")
            .put("kinds", new JSONArray().put("shiny")));
        json.put("pets", list);
        json.put("total", 3);

        NearbyOverlayModel model = NearbyOverlayModel.parse(json);
        assertEquals("大块头", NearbyOverlayModel.petBodyBadgeLabel(model.pets.get(0)));
        assertEquals("小不点", NearbyOverlayModel.petBodyBadgeLabel(model.pets.get(1)));
        assertEquals("", NearbyOverlayModel.petBodyBadgeLabel(model.pets.get(2)));
        assertEquals("", NearbyOverlayModel.petBodyBadgeLabel(null));
    }
}
