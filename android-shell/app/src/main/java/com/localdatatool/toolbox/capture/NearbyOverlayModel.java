package com.localdatatool.toolbox.capture;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 手机悬浮面板的纯数据与几何计算（2026-11-08）。
 *
 * <p>数值口径见 {@code docs/手机悬浮窗-面板规格.md}，本类不持有 Android 依赖，便于单测。</p>
 */
public final class NearbyOverlayModel {

    /** 列表最多渲染 24 条（高度封顶在小地图高度，超出的在框内上下滑动）。 */
    public static final int MAX_ROWS = 24;
    /** 地图 / 雷达最多画 24 个点（网页已按距离截断，这里再兜一层）。 */
    public static final int MAX_MAP_POINTS = 24;
    /** 面板宽度（2026-11-12 档位二：地图 90 + 列表 102 + 两侧 8 + 间距 6 = 214）。 */
    public static final int PANEL_WIDTH = 214;
    /** 球与屏边 / 面板与球 / 面板与屏边的间距。 */
    public static final int EDGE = 8;
    /** 命中区有数据时的高度。 */
    public static final int HIT_HEIGHT = 64;
    /** 命中区无数据时的高度（实测 170 = 44 + 28 + 90 + 8）。 */
    public static final int HIT_EMPTY_HEIGHT = 44;
    /** 标题行相对命中区底部的偏移。 */
    public static final int TITLE_TOP_GAP = 4;
    /** 地图 / 列表相对命中区底部的偏移。 */
    public static final int BODY_TOP_GAP = 28;
    /** 小地图边长（也是列表可视区高度：3 行 28 + 2 个 3 = 90）。 */
    public static final int MAP_SIZE = 90;
    /** 地图与列表之间的横向间距。 */
    public static final int LIST_GAP = 6;
    /** 列表宽度：面板宽度扣掉两侧留白、地图与间距（214 - 8 - 90 - 6 - 8 = 102）。 */
    public static final int LIST_WIDTH = PANEL_WIDTH - EDGE * 2 - MAP_SIZE - LIST_GAP;
    /** 列表行高与行间距（两行紧凑：第一行 16 + 第二行 12 = 28）。 */
    public static final int ROW_HEIGHT = 28;
    public static final int ROW_GAP = 3;
    /** 列表没有内容时的占位高度。 */
    public static final int EMPTY_BODY_HEIGHT = 44;
    /** 底部「还有 N 只」文案行的高度。 */
    public static final int FOOT_TEXT_HEIGHT = 14;
    /** 没有「还有 N 只」时留白。 */
    public static final int FOOT_GAP = 8;
    /** 有「还有 N 只」时留白。 */
    public static final int FOOT_ROW_GAP = 20;

    public static final String ESTIMATED_BADGE = "中心为估算";
    /** 数据停更时的状态行：保留最后一帧，只在脚注位显示这一句（不弹窗、不前红字，2026-11-28）。 */
    public static final String STATUS_PAUSED = "已暂停 · 采集未在刷新";
    public static final String EMPTY_NEARBY_TITLE = "附近暂时没有精灵";
    public static final String EMPTY_NEARBY_HINT = "进入野外后自动出现";
    public static final String WAITING_LOGIN = "登录后显示附近精灵";
    public static final String HIT_TITLE = "战斗采集 · 赛季奇遇";
    public static final String HIT_EMPTY_TEXT = "等待进入赛季奇遇战…";

    public final boolean battle;
    public final boolean nearby;
    public final boolean capturing;
    public final boolean hasKey;
    public final Integer scene;
    public final Double selfX;
    public final Double selfY;
    public final boolean selfEstimated;
    /** 自身坐标来源（packet / odometry / stale / none）；旧网页没有该字段时为 null。 */
    public final String selfSource;
    /** 自身坐标解出时间（epoch ms）；没有为 null。 */
    public final Long selfAt;
    /** 自身朝向（0 = 正北、顺时针，度）；没有朝向数据为 null，地图画圆点而不是箭头。 */
    public final Double selfHeading;
    /** 地图精灵里最近的距离（米）；用于 RocoPerf 判断地图是否跟随。 */
    public final Double nearestM;
    /** 列表：只放命中筛选口径的精灵（最多 {@link #MAX_ROWS} 条）。 */
    public final List<Pet> pets;
    /** 地图：附近所有带坐标的精灵（含未命中筛选的普通精灵，最多 {@link #MAX_MAP_POINTS} 条）。 */
    public final List<Pet> mapPets;
    public final int total;
    public final int rareTotal;
    public final int alertTotal;
    public final long updatedAt;
    /** 战斗区兜底数据（由 nearbyPayload.battle 携带；无遇敌时为 null）。 */
    public final Battle battleData;
    /** 悬浮球强提醒色（"green" / "red" / ""）。 */
    public final String alertTone;
    /**
     * 数据已停更（采集还在，但网页超过 TTL 没刷新）：保留最后一帧数据，
     * 只在脚注位显示「已暂停 · 采集未在刷新」（2026-11-28）。旧网页没有该字段时为 false。
     */
    public final boolean paused;
    /**
     * 网页侧解码轮询实测（2026-11-10）：随 payload 带上来，由壳端 RocoPerf 打印。
     * 旧网页没有 perf 字段时全部为 -1（表示「没有数据」，不是 0ms）。
     */
    public final int perfReadAvg;
    public final int perfReadMax;
    public final int perfDecodeAvg;
    public final int perfDecodeMax;
    public final int perfBytes;
    public final int perfGapAvg;
    public final int perfRounds;

    private NearbyOverlayModel(JSONObject payload) {
        boolean[] panels = parsePanels(payload);
        battle = panels[0];
        nearby = panels[1];
        JSONObject perf = payload.optJSONObject("perf");
        perfReadAvg = perf == null ? -1 : perf.optInt("readAvg", -1);
        perfReadMax = perf == null ? -1 : perf.optInt("readMax", -1);
        perfDecodeAvg = perf == null ? -1 : perf.optInt("decodeAvg", -1);
        perfDecodeMax = perf == null ? -1 : perf.optInt("decodeMax", -1);
        perfBytes = perf == null ? -1 : perf.optInt("bytes", -1);
        perfGapAvg = perf == null ? -1 : perf.optInt("gapAvg", -1);
        perfRounds = perf == null ? -1 : perf.optInt("rounds", -1);
        capturing = payload.optBoolean("capturing", payload.optBoolean("visible", false));
        hasKey = payload.optBoolean("hasKey", true);
        scene = intOrNull(payload, "scene");

        JSONObject self = payload.optJSONObject("self");
        selfX = self == null ? null : numberOrNull(self, "x");
        selfY = self == null ? null : numberOrNull(self, "y");
        selfEstimated = payload.optBoolean("selfEstimated", false);
        selfSource = textOrNull(payload, "selfSource");
        selfAt = longOrNull(payload, "selfAt");
        selfHeading = numberOrNull(payload, "selfHeading");

        List<Pet> parsed = new ArrayList<>();
        JSONArray array = payload.optJSONArray("pets");
        if (array != null) {
            for (int index = 0; index < array.length(); index++) {
                JSONObject item = array.optJSONObject(index);
                if (item != null) parsed.add(new Pet(item));
            }
        }
        if (parsed.size() > MAX_ROWS) {
            parsed = new ArrayList<>(parsed.subList(0, MAX_ROWS));
        }
        pets = Collections.unmodifiableList(parsed);

        // 地图用 mapPets（附近所有带坐标的精灵）；旧网页只给 pets 时退回 pets
        List<Pet> mapped = new ArrayList<>();
        JSONArray mapArray = payload.optJSONArray("mapPets");
        if (mapArray == null) mapArray = array;
        if (mapArray != null) {
            for (int index = 0; index < mapArray.length(); index++) {
                JSONObject item = mapArray.optJSONObject(index);
                if (item != null) mapped.add(new Pet(item));
            }
        }
        if (mapped.size() > MAX_MAP_POINTS) {
            mapped = new ArrayList<>(mapped.subList(0, MAX_MAP_POINTS));
        }
        mapPets = Collections.unmodifiableList(mapped);

        Double closest = null;
        for (Pet pet : mapPets) {
            if (pet.distanceM == null) continue;
            if (closest == null || pet.distanceM < closest) closest = pet.distanceM;
        }
        nearestM = closest;

        int declaredTotal = payload.has("total") ? payload.optInt("total", pets.size()) : pets.size();
        total = Math.max(declaredTotal, pets.size());
        rareTotal = payload.has("rareTotal") ? payload.optInt("rareTotal", countRare()) : countRare();
        alertTotal = payload.has("alertTotal") ? payload.optInt("alertTotal", countAlert()) : countAlert();
        updatedAt = payload.optLong("updatedAt", 0L);
        JSONObject battleObj = payload.optJSONObject("battle");
        battleData = battleObj == null ? null : new Battle(battleObj);
        String explicitTone = textOrNull(payload, "alertTone");
        alertTone = explicitTone == null ? "" : explicitTone;
        paused = payload.optBoolean("paused", false);
    }

    public static NearbyOverlayModel parse(JSONObject payload) {
        return payload == null ? null : new NearbyOverlayModel(payload);
    }

    /**
     * 面板显隐兜底：缺失或非布尔按开；两项都关时回到两者都开。
     */
    public static boolean[] parsePanels(JSONObject payload) {
        boolean battle = true;
        boolean nearby = true;
        JSONObject panels = payload == null ? null : payload.optJSONObject("panels");
        if (panels != null) {
            battle = booleanOrTrue(panels, "battle");
            nearby = booleanOrTrue(panels, "nearby");
        }
        if (!battle && !nearby) {
            battle = true;
            nearby = true;
        }
        return new boolean[] { battle, nearby };
    }

    private static boolean booleanOrTrue(JSONObject object, String key) {
        Object value = object.opt(key);
        return value instanceof Boolean ? (Boolean) value : true;
    }

    /**
     * 地图区到底画不画（2026-11-29 AC-51）。
     *
     * <p>面板跟随采集模式：战斗模式只显示顶部命中区，附近块（标题行 / 列表 / 小地图）整块关掉。
     * 关掉时即使网页给了自身坐标也不画地图，否则面板高度按「只有命中区」算、
     * 地图却还在后面画，两边就对不上了。</p>
     *
     * @param showNearby 附近块是否显示（{@link #nearby}）
     * @param hasMapData 网页是否给了能画地图的自身坐标
     */
    public static boolean mapVisible(boolean showNearby, boolean hasMapData) {
        return showNearby && hasMapData;
    }

    private static Integer intOrNull(JSONObject object, String key) {
        if (!object.has(key) || object.isNull(key)) return null;
        int value = object.optInt(key, Integer.MIN_VALUE);
        return value == Integer.MIN_VALUE ? null : value;
    }

    private static Double numberOrNull(JSONObject object, String key) {
        if (!object.has(key) || object.isNull(key)) return null;
        double value = object.optDouble(key, Double.NaN);
        return Double.isNaN(value) ? null : value;
    }

    private static Long longOrNull(JSONObject object, String key) {
        if (!object.has(key) || object.isNull(key)) return null;
        long value = object.optLong(key, Long.MIN_VALUE);
        return value == Long.MIN_VALUE ? null : value;
    }

    private int countRare() {
        int count = 0;
        for (Pet pet : pets) if (pet.rare) count++;
        return count;
    }

    private int countAlert() {
        int count = 0;
        for (Pet pet : pets) if (pet.alert) count++;
        return count;
    }

    public boolean waitingLogin() {
        return !hasKey && total == 0;
    }

    public int shownRows() {
        return Math.min(pets.size(), MAX_ROWS);
    }

    public int hiddenCount() {
        return Math.max(0, total - shownRows());
    }

    public String orbCountText() {
        return waitingLogin() ? "—" : String.valueOf(total);
    }

    public String titleText() {
        return "附近 " + total + " · 稀有 " + rareTotal;
    }

    public String footText() {
        return "还有 " + hiddenCount() + " 只未显示";
    }

    /** 列表内容高度：行数 × 行高，空列表用占位高度。 */
    public static int listHeight(int rows) {
        int safe = Math.max(0, Math.min(rows, MAX_ROWS));
        return safe > 0 ? safe * ROW_HEIGHT + (safe - 1) * ROW_GAP : EMPTY_BODY_HEIGHT;
    }

    /** 列表可视区域高度：不超过小地图，超出的在框内上下滑动。 */
    public static int bodyHeight(int rows, boolean hasMap) {
        if (hasMap) return MAP_SIZE;
        return Math.min(listHeight(rows), MAP_SIZE);
    }

    /**
     * 面板总高度。
     *
     * @param showBattle 是否显示顶部命中区
     * @param hasHit     命中区是否有数据
     * @param showNearby 是否显示附近面板
     * @param rows       实际渲染的列表行数（已截断）
     * @param hasMap     是否有可用的网页地图
     * @param hidden     未显示的条数
     */
    public static int panelHeight(boolean showBattle, boolean hasHit, boolean showNearby,
                                  int rows, boolean hasMap, int hidden) {
        return panelHeight(showBattle, hasHit, showNearby, rows, hasMap, hidden, false);
    }

    /**
     * 面板总高度（2026-11-28 加停更状态行）。
     *
     * @param paused 数据停更：脚注位固定显示状态行，高度按「有脚注」预留
     */
    public static int panelHeight(boolean showBattle, boolean hasHit, boolean showNearby,
                                  int rows, boolean hasMap, int hidden, boolean paused) {
        int hitHeight = 0;
        if (showBattle) hitHeight = hasHit ? HIT_HEIGHT : HIT_EMPTY_HEIGHT;
        if (!showNearby) return hitHeight;
        int bodyHeight = bodyHeight(rows, hasMap);
        int footGap = hidden > 0 || paused ? FOOT_ROW_GAP : FOOT_GAP;
        return hitHeight + BODY_TOP_GAP + bodyHeight + footGap;
    }

    /** 读取与网页同一份标定表，只关心有哪些场景有地图。 */
    public static Set<Integer> parseMapScenes(String json) {
        Set<Integer> scenes = new HashSet<>();
        if (json == null || json.isEmpty()) return scenes;
        try {
            JSONObject maps = new JSONObject(json).optJSONObject("maps");
            if (maps == null) return scenes;
            java.util.Iterator<String> keys = maps.keys();
            while (keys.hasNext()) {
                try {
                    scenes.add(Integer.parseInt(keys.next()));
                } catch (NumberFormatException ignored) {
                    // 非场景键直接跳过
                }
            }
        } catch (Exception ignored) {
            return new HashSet<>();
        }
        return scenes;
    }

    public static final class Pet {
        public final String key;
        public final String name;
        public final int level;
        public final List<String> kinds;
        public final boolean rare;
        public final boolean alert;
        public final String nature;
        public final String gender;
        public final Double distanceM;
        public final String bearingLabel;
        /** 8 方位箭头（↗ / ← …）；距离太近时为空。 */
        public final String bearingArrow;
        /** 高 / 重百分位（0-100），壳端按一位小数截断显示。 */
        public final Double heightPct;
        public final Double weightPct;
        /** 命中原因：demand / alert / rare / colorful / shiny / pollution；没有为 null。 */
        public final String reason;
        /** 原始声音分贝；payload 里没有该字段时为 null。 */
        public final Double voiceDb;
        public final Double x;
        public final Double y;

        Pet(JSONObject item) {
            key = item.optString("key", "");
            name = item.optString("name", "");
            level = item.optInt("level", 0);
            List<String> parsedKinds = new ArrayList<>();
            JSONArray array = item.optJSONArray("kinds");
            if (array != null) {
                for (int index = 0; index < array.length(); index++) {
                    String kind = array.optString(index, "");
                    if (!kind.isEmpty()) parsedKinds.add(kind);
                }
            }
            kinds = Collections.unmodifiableList(parsedKinds);
            rare = item.optBoolean("rare", false);
            alert = item.optBoolean("alert", false);
            nature = item.optString("nature", "");
            gender = item.optString("gender", "");
            distanceM = numberOrNull(item, "distanceM");
            bearingLabel = item.optString("bearingLabel", "");
            bearingArrow = item.optString("bearingArrow", "");
            heightPct = numberOrNull(item, "heightPct");
            weightPct = numberOrNull(item, "weightPct");
            // JSON 里的显式 null 不能用 optString：Android 会返回字面量 "null"（2026-11-10 真机反馈）
            reason = textOrNull(item, "reason");
            voiceDb = numberOrNull(item, "voiceDb");
            x = numberOrNull(item, "x");
            y = numberOrNull(item, "y");
        }
    }

    /**
     * 列表卡片底色档位（1.3.6 六种，优先级从高到低）：
     * 命中需求 &gt; 炫彩 &gt; 异色 &gt; 污染 &gt; 稀有 &gt; 普通。
     */
    public enum RowTone { DEMAND, COLORFUL, SHINY, POLLUTION, RARE, NORMAL }

    public static RowTone toneOf(Pet pet) {
        if ("demand".equals(pet.reason)) return RowTone.DEMAND;
        if (pet.kinds.contains("colorful")) return RowTone.COLORFUL;
        if (pet.kinds.contains("shiny")) return RowTone.SHINY;
        if (pet.kinds.contains("pollution")) return RowTone.POLLUTION;
        if (pet.rare) return RowTone.RARE;
        return RowTone.NORMAL;
    }

    /**
     * 百分位文案：只截断不四舍五入（12.38 → 12.3，0.29 → 0.2），保留一位小数。
     */
    public static String pctText(Double value) {
        if (value == null || !Double.isFinite(value)) return "—";
        // 安卓没有 Math.trunc（Java 9），负数也要向零截断
        double scaled = value * 10;
        double truncated = (scaled < 0 ? Math.ceil(scaled) : Math.floor(scaled)) / 10.0d;
        return String.format(java.util.Locale.US, "%.1f%%", truncated);
    }

    /** 距离文案：整数米，没有距离时给占位。 */
    public static String distanceText(Pet pet) {
        if (pet.distanceM == null) return "—";
        return Math.round(pet.distanceM) + "m";
    }

    /**
     * 旧口径的第一行（名称之后）：距离 · 方位箭头 · xx级。
     * 两行卡片第一行改用它拆开的 {@link #levelText} / {@link #distanceArrowText}，本方法只为兼容保留。
     */
    public static String metaTextLine1(Pet pet) {
        StringBuilder builder = new StringBuilder(distanceText(pet));
        append(builder, pet.bearingArrow);
        append(builder, pet.level > 0 ? pet.level + "级" : "");
        return builder.toString();
    }

    /** 两行卡片第一行左侧的等级（「Lv38」）；没有等级时为空。 */
    public static String levelText(Pet pet) {
        return pet.level > 0 ? "Lv" + pet.level : "";
    }

    /** 两行卡片第一行右侧的方位与距离（「↗ 72m」）；没有方向时只给距离。 */
    public static String distanceArrowText(Pet pet) {
        StringBuilder builder = new StringBuilder();
        append(builder, pet.bearingArrow);
        append(builder, distanceText(pet));
        return builder.toString();
    }

    /**
     * 卡片第二行：高:xx.x% · 重:xx.x% · 声音（直接给分贝值，不写「婉转声 / 粗嗓门」）。
     */
    public static String metaTextLine2(Pet pet) {
        StringBuilder builder = new StringBuilder();
        append(builder, pet.heightPct == null ? "" : "高:" + pctText(pet.heightPct));
        append(builder, pet.weightPct == null ? "" : "重:" + pctText(pet.weightPct));
        append(builder, voiceText(pet));
        return builder.toString();
    }

    /** 卡片第一行体型徽章文案：含 big 返回「大块头」，含 small 返回「小不点」，否则空串。 */
    public static String petBodyBadgeLabel(Pet pet) {
        if (pet == null || pet.kinds == null) return "";
        if (pet.kinds.contains("big")) return "大块头";
        if (pet.kinds.contains("small")) return "小不点";
        return "";
    }

    /** 声音只显示具体分贝（用户要求）；没有数据整段省略，不输出 null。 */
    private static String voiceText(Pet pet) {
        if (pet.voiceDb == null) return "";
        long db = Math.round(pet.voiceDb);
        return (db > 0 ? "+" : "") + db + "dB";
    }

    private static String textOrNull(JSONObject item, String key) {
        if (!item.has(key) || item.isNull(key)) return null;
        String value = item.optString(key, "");
        return value.isEmpty() ? null : value;
    }

    private static void append(StringBuilder builder, String part) {
        if (part == null || part.isEmpty()) return;
        if (builder.length() > 0) builder.append(' ');
        builder.append(part);
    }

    /** 战斗区兜底数据结构（来自 nearbyPayload.battle，兼容 S6 三守卫与全部个体属性）。 */
    public static final class Battle {
        public final String guardName;
        public final String name;
        public final int level;
        public final String gender;
        public final String nature;
        public final Double heightM;
        public final Double weightKg;
        public final Double heightPct;
        public final Double weightPct;
        public final Double voiceDb;
        public final List<String> bodyKinds;
        public final List<String> kinds;
        public final boolean hitTarget;

        Battle(JSONObject item) {
            guardName = item.optString("guardName", "");
            name = item.optString("name", "");
            level = item.optInt("level", 0);
            gender = item.optString("gender", "");
            nature = textOrNull(item, "nature");
            heightM = numberOrNull(item, "heightM");
            weightKg = numberOrNull(item, "weightKg");
            heightPct = numberOrNull(item, "heightPct");
            weightPct = numberOrNull(item, "weightPct");
            voiceDb = numberOrNull(item, "voiceDb");
            bodyKinds = stringList(item.optJSONArray("bodyKinds"));
            kinds = stringList(item.optJSONArray("kinds"));
            hitTarget = item.optBoolean("hitTarget", false);
        }

        private static List<String> stringList(JSONArray array) {
            List<String> list = new ArrayList<>();
            if (array != null) {
                for (int index = 0; index < array.length(); index++) {
                    String value = array.optString(index, "");
                    if (!value.isEmpty()) list.add(value);
                }
            }
            return Collections.unmodifiableList(list);
        }
    }

    /** 战斗区单个渲染芯片（纯数据，便于单测）。 */
    public static final class BattleField {
        public final String text;
        public final boolean primary;
        public final boolean hot;
        public final String tone;
        public final int row;

        public BattleField(String text, boolean primary, boolean hot, String tone, int row) {
            this.text = text;
            this.primary = primary;
            this.hot = hot;
            this.tone = tone == null ? "" : tone;
            this.row = row;
        }
    }

    /** 战斗区性别符号：公 -> ♂，母 -> ♀。 */
    public static String battleGenderText(String gender) {
        if (gender == null || gender.isEmpty()) return "";
        if ("公".equals(gender)) return "♂";
        if ("母".equals(gender)) return "♀";
        return gender;
    }

    /** 战斗区声音分贝文案：保留负分贝有符号显示如 "-13 dB"；缺失时给占位。 */
    public static String battleVoiceText(Double voiceDb) {
        if (voiceDb == null || !Double.isFinite(voiceDb)) return "声音 --";
        long db = Math.round(voiceDb);
        return (db > 0 ? "+" : "") + db + " dB";
    }

    // ───────────────────────── 战斗区 HUD v3（2027-01-01 二期）─────────────────────────
    // 轻量顶栏（精灵名 · 性别 · 等级 + 紧凑「命中」徽标）+ 满宽矩形核心区：
    // 彩色特征徽章带 + 3 列等宽深色数据卡（性格 / 高重% / 声音 dB）。

    /** 战斗区轻量顶栏：`精灵名 · ♂/♀ · Lv.xx`，缺失段自动略过。 */
    public static String battleHeadline(Battle battle) {
        if (battle == null) return "";
        String displayName = !battle.name.isEmpty() ? battle.name : battle.guardName;
        StringBuilder builder = new StringBuilder();
        if (!displayName.isEmpty()) builder.append(displayName);
        String gender = battleGenderText(battle.gender);
        if (!gender.isEmpty()) {
            if (builder.length() > 0) builder.append(" · ");
            builder.append(gender);
        }
        if (battle.level > 0) {
            if (builder.length() > 0) builder.append(" · ");
            builder.append("Lv.").append(battle.level);
        }
        return builder.toString();
    }

    /** 战斗区彩色特征徽章（异色 / 奇异 / 污染 / 炫彩 / 体型 / 声音），去重保序。 */
    public static final class BattleBadge {
        public final String label;
        public final String tone;

        public BattleBadge(String label, String tone) {
            this.label = label == null ? "" : label;
            this.tone = tone == null ? "" : tone;
        }
    }

    public static List<BattleBadge> battleBadges(Battle battle) {
        if (battle == null) return Collections.emptyList();
        List<BattleBadge> badges = new ArrayList<>();
        for (String kind : mergedKinds(battle)) {
            String label = badgeLabelOf(kind);
            if (!label.isEmpty()) badges.add(new BattleBadge(label, badgeToneOf(kind)));
        }
        return badges;
    }

    /** 战斗 HUD 顶部徽章栏放行的 tone：特性（异色/奇异/污染/炫彩）+ 体型（大块头/小不点）。 */
    public static boolean isBattleHeaderBadgeTone(String tone) {
        return "shiny".equals(tone)
            || "exotic".equals(tone)
            || "pollution".equals(tone)
            || "colorful".equals(tone)
            || "body".equals(tone);
    }

    /** 战斗个体是否命中大块头 / 小不点（用于第三行体重/身高文字高亮）。 */
    public static boolean battleHasBodyHighlight(Battle battle) {
        if (battle == null) return false;
        return battle.bodyKinds.contains("big")
            || battle.bodyKinds.contains("small")
            || battle.kinds.contains("big")
            || battle.kinds.contains("small");
    }

    /** 战斗个体声音极端值档位：0 = 普通，1 = 96 <= |dB| < 100，2 = |dB| >= 100。 */
    public static int battleVoiceHighlightLevel(Double voiceDb) {
        if (voiceDb == null || !Double.isFinite(voiceDb)) return 0;
        double absDb = Math.abs(voiceDb);
        if (absDb >= 100.0) return 2;
        if (absDb >= 96.0) return 1;
        return 0;
    }

    /** 战斗区性格值：没有确认/缺失时给「—」，不伪造性格。 */
    public static String battleNatureText(Battle battle) {
        if (battle == null || battle.nature == null || battle.nature.isEmpty()) return "—";
        return battle.nature;
    }

    /** 身高百分位一行（如「高98.7%」）；缺失给「高—」，不显示假的 0%。 */
    public static String battleHeightLine(Battle battle) {
        return "高" + pctCompact(battle == null ? null : battle.heightPct);
    }

    /** 体重百分位一行（如「重99.1%」）；缺失给「重—」。 */
    public static String battleWeightLine(Battle battle) {
        return "重" + pctCompact(battle == null ? null : battle.weightPct);
    }

    /** 中间数据卡的两行值（13–14sp 加粗，避免窄卡放不下「98.7%/99.1%」）。 */
    public static String battleBodyLines(Battle battle) {
        return battleHeightLine(battle) + "\n" + battleWeightLine(battle);
    }

    /** 战斗区声音值：保留负分贝有符号显示（如「-13 dB」）；缺失给「—」。 */
    public static String battleVoiceValueText(Double voiceDb) {
        if (voiceDb == null || !Double.isFinite(voiceDb)) return "—";
        long db = Math.round(voiceDb);
        return (db > 0 ? "+" : "") + db + " dB";
    }

    /**
     * 2027-01-01 HUD v4：高的完整值——先原始数值（米），再百分位，如「1.8m · 98.7%」。
     * 缺哪项就只显示另一项；全缺给「—」，不伪造 0。
     */
    public static String battleHeightValue(Battle battle) {
        return battleMetricValue(
            battle == null ? null : battle.heightM,
            battle == null ? null : battle.heightPct,
            "m",
            2);
    }

    /** 2027-01-01 HUD v4：重的完整值——先原始数值（kg），再百分位，如「82kg · 99.1%」。 */
    public static String battleWeightValue(Battle battle) {
        return battleMetricValue(
            battle == null ? null : battle.weightKg,
            battle == null ? null : battle.weightPct,
            "kg",
            3);
    }

    private static String battleMetricValue(Double raw, Double pct, String unit, int decimals) {
        String rawText = "";
        if (raw != null && Double.isFinite(raw)) {
            String number = String.format(
                java.util.Locale.US, "%." + decimals + "f", raw);
            while (number.endsWith("0")) number = number.substring(0, number.length() - 1);
            if (number.endsWith(".")) number = number.substring(0, number.length() - 1);
            rawText = number + unit;
        }
        String pctPart = pct != null && Double.isFinite(pct) ? pctCompact(pct) : "";
        String pctWrapped = pctPart.isEmpty() ? "" : "(" + pctPart + ")";
        if (!rawText.isEmpty() && !pctWrapped.isEmpty()) return rawText + " " + pctWrapped;
        if (!rawText.isEmpty()) return rawText;
        if (!pctWrapped.isEmpty()) return pctWrapped;
        return "—";
    }

    /**
     * 性格的增益方向（如大胆 → 物攻↑）；未确认 / 未知性格返回空串。
     * 30 条映射逐条来自 data/natures.json（wiki TrainingReference 烘焙），不靠猜。
     */
    public static String battleNaturePlus(Battle battle) {
        return natureModifier(battle == null ? null : battle.nature, 1);
    }

    /** 性格的减益方向（如大胆 → 物防↓）；未确认 / 未知性格返回空串。 */
    public static String battleNatureMinus(Battle battle) {
        return natureModifier(battle == null ? null : battle.nature, 2);
    }

    private static final String[][] NATURE_MODIFIERS = {
            {"大胆", "物攻↑", "物防↓"},
            {"固执", "物攻↑", "魔攻↓"},
            {"调皮", "物攻↑", "魔防↓"},
            {"勇敢", "物攻↑", "速度↓"},
            {"逞强", "物攻↑", "生命↓"},
            {"稳重", "物防↑", "物攻↓"},
            {"天真", "物防↑", "魔攻↓"},
            {"懒散", "物防↑", "魔防↓"},
            {"悠闲", "物防↑", "速度↓"},
            {"坦率", "物防↑", "生命↓"},
            {"聪明", "魔攻↑", "物攻↓"},
            {"专注", "魔攻↑", "物防↓"},
            {"偏执", "魔攻↑", "魔防↓"},
            {"冷静", "魔攻↑", "速度↓"},
            {"理性", "魔攻↑", "生命↓"},
            {"警惕", "魔防↑", "物攻↓"},
            {"温顺", "魔防↑", "物防↓"},
            {"害羞", "魔防↑", "魔攻↓"},
            {"慎重", "魔防↑", "速度↓"},
            {"焦虑", "魔防↑", "生命↓"},
            {"胆小", "速度↑", "物攻↓"},
            {"急躁", "速度↑", "物防↓"},
            {"开朗", "速度↑", "魔攻↓"},
            {"莽撞", "速度↑", "魔防↓"},
            {"热情", "速度↑", "生命↓"},
            {"沉默", "生命↑", "物攻↓"},
            {"忧郁", "生命↑", "物防↓"},
            {"平和", "生命↑", "魔攻↓"},
            {"粗心", "生命↑", "魔防↓"},
            {"踏实", "生命↑", "速度↓"},
    };

    private static String natureModifier(String nature, int index) {
        if (nature == null || nature.isEmpty()) return "";
        for (String[] row : NATURE_MODIFIERS) {
            if (row[0].equals(nature)) return row[index];
        }
        return "";
    }

    private static String pctCompact(Double value) {
        if (value == null || !Double.isFinite(value)) return "—";
        String pct = pctText(value);
        return pct.endsWith(".0%") ? pct.substring(0, pct.length() - 3) + "%" : pct;
    }

    /**
     * 旧版战斗 payload 的 fields（名字 / 性别 / 等级 / 徽章 / 性格 / 声音 / 身高 / 体重）
     * → 新 HUD 需要的结构化 Battle。只用于兼容旧网页或只调过 updateBattleOverlay 的壳调用。
     */
    public static Battle fromLegacyFields(JSONArray fields, boolean hitTarget) {
        if (fields == null) return null;
        String name = "";
        String gender = "";
        int level = 0;
        String nature = null;
        Double voiceDb = null;
        Double heightPct = null;
        Double weightPct = null;
        List<String> kinds = new ArrayList<>();
        List<String> bodyKinds = new ArrayList<>();
        boolean hasAny = false;
        for (int index = 0; index < fields.length(); index++) {
            JSONObject field = fields.optJSONObject(index);
            if (field == null) continue;
            String text = field.optString("text", "").trim();
            if (text.isEmpty()) continue;
            hasAny = true;
            if (field.optInt("row", 1) == 1) {
                if ("♂".equals(text)) gender = "公";
                else if ("♀".equals(text)) gender = "母";
                else if (text.matches("\\d+级")) level = parseIntOr(text.substring(0, text.length() - 1), 0);
                else if (text.matches("Lv\\.?\\s*\\d+")) {
                    level = parseIntOr(text.replace("Lv", "").replace(".", "").trim(), 0);
                } else if (name.isEmpty()) name = text;
                continue;
            }
            String kind = kindOfBadgeLabel(text);
            if (!kind.isEmpty()) {
                if (!kinds.contains(kind)) kinds.add(kind);
                if (("big".equals(kind) || "small".equals(kind)) && !bodyKinds.contains(kind)) {
                    bodyKinds.add(kind);
                }
                continue;
            }
            if (text.endsWith("dB")) {
                if (voiceDb == null) {
                    voiceDb = parseDoubleOrNull(text.substring(0, text.length() - 2).trim());
                }
                continue;
            }
            if (text.contains("声音") && (text.contains("--") || text.contains("—"))) continue;
            if (text.contains("性格") && (text.contains("--") || text.contains("—"))) continue;
            if (text.contains("kg") || text.contains("m（") || text.contains("m(")) {
                Double pct = trailingPercent(text);
                if (text.contains("kg")) weightPct = pct;
                else heightPct = pct;
                continue;
            }
            if (nature == null) nature = text;
        }
        if (!hasAny) return null;
        try {
            JSONObject item = new JSONObject();
            item.put("guardName", "");
            item.put("name", name);
            item.put("level", level);
            item.put("gender", gender);
            item.put("nature", nature == null ? JSONObject.NULL : nature);
            item.put("heightPct", heightPct == null ? JSONObject.NULL : heightPct);
            item.put("weightPct", weightPct == null ? JSONObject.NULL : weightPct);
            item.put("voiceDb", voiceDb == null ? JSONObject.NULL : voiceDb);
            item.put("bodyKinds", new JSONArray(bodyKinds));
            item.put("kinds", new JSONArray(kinds));
            item.put("hitTarget", hitTarget);
            return new Battle(item);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String kindOfBadgeLabel(String label) {
        if ("异色".equals(label)) return "shiny";
        if ("奇异".equals(label)) return "exotic";
        if ("污染".equals(label)) return "pollution";
        if ("炫彩".equals(label)) return "colorful";
        if ("大块头".equals(label)) return "big";
        if ("小不点".equals(label)) return "small";
        if ("婉转声".equals(label)) return "high";
        if ("粗嗓门".equals(label)) return "low";
        return "";
    }

    private static int parseIntOr(String value, int fallback) {
        try {
            return Integer.parseInt(value);
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    private static Double parseDoubleOrNull(String value) {
        try {
            double parsed = Double.parseDouble(value);
            return Double.isFinite(parsed) ? parsed : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static Double trailingPercent(String text) {
        int open = Math.max(text.lastIndexOf('（'), text.lastIndexOf('('));
        int pct = text.indexOf('%', Math.max(open, 0));
        if (open < 0 || pct < 0 || pct <= open + 1) return null;
        return parseDoubleOrNull(text.substring(open + 1, pct).trim());
    }

    /**
     * 合并徽章来源并去重保序：显式 kinds → bodyKinds → 声音阈值 → S6 守卫隐含牌。
     * 1659 酸涩的记忆=污染、1660 奇妙的记忆=奇异、1662 美好的记忆=普通或异色（不额外推断）。
     */
    private static List<String> mergedKinds(Battle battle) {
        List<String> merged = new ArrayList<>(battle.kinds);
        for (String bodyKind : battle.bodyKinds) {
            if (!merged.contains(bodyKind)) merged.add(bodyKind);
        }
        if (battle.voiceDb != null && Double.isFinite(battle.voiceDb)) {
            if (battle.voiceDb >= 96 && !merged.contains("high")) merged.add("high");
            else if (battle.voiceDb <= -96 && !merged.contains("low")) merged.add("low");
        }
        String guard = battle.guardName == null ? "" : battle.guardName;
        if (guard.contains("酸涩") || guard.contains("1659")) {
            if (!merged.contains("pollution")) merged.add("pollution");
        } else if (guard.contains("奇妙") || guard.contains("1660")) {
            if (!merged.contains("exotic")) merged.add("exotic");
        }
        return merged;
    }

    /**
     * 悬浮球强提醒环颜色口径：
     * - 战斗命中目标优先返回 "green"（除非显式指定 "red"）；
     * - 显式传入 "green" / "red" 直接采用；
     * - 附近存在强提醒（alertTotal > 0）返回 "red"；
     * - 否则返回 ""（关闭呼吸灯）。
     */
    public static String resolveAlertTone(boolean battleHit, int alertTotal, String explicitTone) {
        if ("red".equals(explicitTone)) return "red";
        if (battleHit || "green".equals(explicitTone)) return "green";
        if (alertTotal > 0) return "red";
        return "";
    }

    /**
     * 将 nearbyPayload.battle 转换为两行分层芯片列表：
     * - 第一行（对标游戏内）：精灵名 + 性别 + 等级；
     * - 第二行（小助手核心重点）：彩色徽章（异色/奇异/污染/炫彩/体型/声音）+ 性格 + 声音分贝 + 高/重%。
     */
    public static List<BattleField> battleFields(Battle battle) {
        if (battle == null) return Collections.emptyList();
        String displayName = !battle.name.isEmpty() ? battle.name : battle.guardName;
        if (displayName.isEmpty() && battle.level <= 0) return Collections.emptyList();

        List<BattleField> fields = new ArrayList<>();
        if (!displayName.isEmpty()) {
            fields.add(new BattleField(displayName, true, false, "", 1));
        }
        String gender = battleGenderText(battle.gender);
        if (!gender.isEmpty()) {
            fields.add(new BattleField(gender, false, false, "", 1));
        }
        if (battle.level > 0) {
            fields.add(new BattleField(battle.level + "级", false, false, "", 1));
        }

        // 第二行：先放稀有/变异/体型/声音彩色徽章（去重保序）
        List<String> mergedKinds = mergedKinds(battle);
        boolean bodyHot = mergedKinds.contains("big") || mergedKinds.contains("small");
        for (String kind : mergedKinds) {
            String label = badgeLabelOf(kind);
            if (!label.isEmpty()) {
                fields.add(new BattleField(label, false, true, badgeToneOf(kind), 2));
            }
        }

        // 性格
        if (battle.nature != null && !battle.nature.isEmpty()) {
            fields.add(new BattleField(battle.nature, false, false, "", 2));
        } else {
            fields.add(new BattleField("性格 --", false, false, "muted", 2));
        }

        // 声音分贝（保留负分贝有符号显示如 -13 dB）
        boolean hasVoice = battle.voiceDb != null && Double.isFinite(battle.voiceDb);
        boolean voiceHot = hasVoice && (battle.voiceDb >= 96 || battle.voiceDb <= -96);
        fields.add(new BattleField(
            battleVoiceText(battle.voiceDb),
            false,
            voiceHot,
            !hasVoice ? "muted" : (voiceHot ? "voice" : ""),
            2));

        // 身高 / 体重百分比
        if (battle.heightPct != null && Double.isFinite(battle.heightPct)) {
            fields.add(new BattleField(
                "高 " + pctText(battle.heightPct),
                false,
                bodyHot,
                bodyHot ? "body" : "",
                2));
        }
        if (battle.weightPct != null && Double.isFinite(battle.weightPct)) {
            fields.add(new BattleField(
                "重 " + pctText(battle.weightPct),
                false,
                bodyHot,
                bodyHot ? "body" : "",
                2));
        }
        return fields;
    }

    private static String badgeLabelOf(String kind) {
        if ("shiny".equals(kind)) return "异色";
        if ("exotic".equals(kind)) return "奇异";
        if ("pollution".equals(kind)) return "污染";
        if ("colorful".equals(kind)) return "炫彩";
        if ("big".equals(kind)) return "大块头";
        if ("small".equals(kind)) return "小不点";
        if ("high".equals(kind)) return "婉转声";
        if ("low".equals(kind)) return "粗嗓门";
        return "";
    }

    private static String badgeToneOf(String kind) {
        if ("shiny".equals(kind)) return "shiny";
        if ("exotic".equals(kind)) return "exotic";
        if ("pollution".equals(kind)) return "pollution";
        if ("colorful".equals(kind)) return "colorful";
        if ("big".equals(kind) || "small".equals(kind)) return "body";
        if ("high".equals(kind) || "low".equals(kind)) return "voice";
        return "";
    }
}
