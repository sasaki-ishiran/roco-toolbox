package com.localdatatool.toolbox.capture;

import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.style.ForegroundColorSpan;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * 战斗区 HUD（2027-01-01 v5 定稿版）。
 *
 * <p>三行排版（无左侧图标资源，不硬画守卫图标）：</p>
 * <ol>
 *   <li>特性与体型徽章（异色 / 奇异 / 污染 / 炫彩 / 大块头 / 小不点）在精灵名前同一行，名字后跟性别（公蓝 / 母粉），
 *       右上角 Lv.xx 与原有绿色「命中」小标。</li>
 *   <li>性格名 + 增益↑ + 减益↓ + 声音（例：大胆　物攻↑　物防↓　声音 +58 dB；±96/±100dB 加粗高亮）。</li>
 *   <li>体重值 + 括号百分比、身高值 + 括号百分比（例：体重 81.007kg (99.1%)　身高 1.43m (98.7%)；命中大块头/小不点时橙色加粗）。</li>
 * </ol>
 * <p>不显示盾血 / 未破盾。背景渐变/云团由 {@link HudBackdropDrawable} 画在外层容器上。</p>
 */
final class BattleHudView extends LinearLayout {

    private static final int COLOR_NAME = 0xFFF8FAFC;
    private static final int COLOR_MUTED = 0xFF94A3B8;
    private static final int COLOR_BODY = 0xFFCBD5E1;
    private static final int COLOR_PLUS = 0xFF4ADE80;
    private static final int COLOR_MINUS = 0xFFFB7185;
    private static final int COLOR_GENDER_MALE = 0xFF3B82F6;
    private static final int COLOR_GENDER_FEMALE = 0xFFEC4899;
    private static final int COLOR_HIT_BG = 0xFF10B981;
    private static final int COLOR_EMPTY = 0xFF94A3B8;
    private static final int COLOR_BODY_HIGHLIGHT_DARK = 0xFFFB923C;
    private static final int COLOR_BODY_HIGHLIGHT_LIGHT = 0xFFC2410C;
    private static final int COLOR_VOICE_100_DARK = 0xFFFB7185;
    private static final int COLOR_VOICE_100_LIGHT = 0xFFE11D48;
    private static final int COLOR_VOICE_96_DARK = 0xFF60A5FA;
    private static final int COLOR_VOICE_96_LIGHT = 0xFF2563EB;

    private final LinearLayout headerRow;
    private final LinearLayout badgesRow;
    private final TextView nameText;
    private final TextView genderText;
    private final TextView levelText;
    private final TextView hitBadge;
    private final LinearLayout natureRow;
    private final TextView natureText;
    private final TextView naturePlusText;
    private final TextView natureMinusText;
    private final TextView voiceText;
    private final LinearLayout bodyRow;
    private final TextView weightText;
    private final TextView heightText;
    private final TextView emptyView;
    private boolean lightTheme = false;
    private float sizeScale = 1f;
    private String badgeSignature = "";

    BattleHudView(Context context) {
        super(context);
        setOrientation(VERTICAL);
        setLayoutParams(new LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        headerRow = new LinearLayout(context);
        headerRow.setOrientation(HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        badgesRow = new LinearLayout(context);
        badgesRow.setOrientation(HORIZONTAL);
        badgesRow.setGravity(Gravity.CENTER_VERTICAL);

        nameText = new TextView(context);
        nameText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
        nameText.setTextColor(COLOR_NAME);
        nameText.setTypeface(Typeface.DEFAULT_BOLD);
        nameText.setIncludeFontPadding(false);
        nameText.setSingleLine(true);
        nameText.setEllipsize(TextUtils.TruncateAt.END);

        genderText = new TextView(context);
        genderText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        genderText.setTypeface(Typeface.DEFAULT_BOLD);
        genderText.setIncludeFontPadding(false);
        genderText.setSingleLine(true);

        levelText = new TextView(context);
        levelText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f);
        levelText.setTextColor(COLOR_MUTED);
        levelText.setIncludeFontPadding(false);
        levelText.setSingleLine(true);
        levelText.setFontFeatureSettings("tnum");

        hitBadge = new TextView(context);
        hitBadge.setText("命中");
        hitBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 9f);
        hitBadge.setTextColor(0xFFFFFFFF);
        hitBadge.setTypeface(Typeface.DEFAULT_BOLD);
        hitBadge.setIncludeFontPadding(false);
        hitBadge.setGravity(Gravity.CENTER);
        hitBadge.setPadding(dp(4), dp(1), dp(4), dp(2));
        GradientDrawable hitBg = new GradientDrawable();
        hitBg.setColor(COLOR_HIT_BG);
        hitBg.setCornerRadius(dpF(4));
        hitBadge.setBackground(hitBg);
        hitBadge.setVisibility(GONE);

        headerRow.addView(badgesRow, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout.LayoutParams nameParams = new LinearLayout.LayoutParams(
            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        nameParams.leftMargin = dp(3);
        headerRow.addView(nameText, nameParams);

        LinearLayout.LayoutParams genderParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        genderParams.leftMargin = dp(2);
        headerRow.addView(genderText, genderParams);

        LinearLayout.LayoutParams levelParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        levelParams.leftMargin = dp(4);
        headerRow.addView(levelText, levelParams);

        LinearLayout.LayoutParams hitParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hitParams.leftMargin = dp(4);
        headerRow.addView(hitBadge, hitParams);

        addView(headerRow, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // 第二行：性格 + 增益↑ + 减益↓ + 声音
        natureRow = new LinearLayout(context);
        natureRow.setOrientation(HORIZONTAL);
        natureRow.setGravity(Gravity.CENTER_VERTICAL);

        natureText = new TextView(context);
        natureText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        natureText.setTextColor(COLOR_NAME);
        natureText.setTypeface(Typeface.DEFAULT_BOLD);
        natureText.setIncludeFontPadding(false);
        natureText.setSingleLine(true);
        natureRow.addView(natureText, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        naturePlusText = new TextView(context);
        naturePlusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        naturePlusText.setTextColor(COLOR_BODY);
        naturePlusText.setTypeface(Typeface.DEFAULT_BOLD);
        naturePlusText.setIncludeFontPadding(false);
        naturePlusText.setSingleLine(true);
        LinearLayout.LayoutParams plusParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        plusParams.leftMargin = dp(4);
        natureRow.addView(naturePlusText, plusParams);

        natureMinusText = new TextView(context);
        natureMinusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        natureMinusText.setTextColor(COLOR_BODY);
        natureMinusText.setTypeface(Typeface.DEFAULT_BOLD);
        natureMinusText.setIncludeFontPadding(false);
        natureMinusText.setSingleLine(true);
        LinearLayout.LayoutParams minusParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        minusParams.leftMargin = dp(4);
        natureRow.addView(natureMinusText, minusParams);

        voiceText = new TextView(context);
        voiceText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        voiceText.setTextColor(COLOR_BODY);
        voiceText.setIncludeFontPadding(false);
        voiceText.setSingleLine(true);
        voiceText.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams voiceParams = new LinearLayout.LayoutParams(
            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        voiceParams.leftMargin = dp(7);
        natureRow.addView(voiceText, voiceParams);

        LinearLayout.LayoutParams natureRowParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        natureRowParams.topMargin = dp(5);
        addView(natureRow, natureRowParams);

        // 第三行：体重(百分比) + 身高(百分比)
        bodyRow = new LinearLayout(context);
        bodyRow.setOrientation(HORIZONTAL);
        bodyRow.setGravity(Gravity.CENTER_VERTICAL);

        weightText = bodyValue();
        bodyRow.addView(weightText, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        heightText = bodyValue();
        LinearLayout.LayoutParams heightParams = new LinearLayout.LayoutParams(
            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        heightParams.leftMargin = dp(10);
        bodyRow.addView(heightText, heightParams);

        LinearLayout.LayoutParams bodyRowParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bodyRowParams.topMargin = dp(3);
        addView(bodyRow, bodyRowParams);

        emptyView = new TextView(context);
        emptyView.setText(NearbyOverlayModel.HIT_EMPTY_TEXT);
        emptyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        emptyView.setTextColor(COLOR_EMPTY);
        emptyView.setIncludeFontPadding(false);
        emptyView.setSingleLine(true);
        emptyView.setEllipsize(TextUtils.TruncateAt.END);
        addView(emptyView, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        bind(null, false);
    }

    /** 绑定当前战斗个体与命中态；null / 空战斗自动落到单行空态。 */
    void bind(NearbyOverlayModel.Battle battle, boolean hit) {
        boolean hasBattle = battle != null && !NearbyOverlayModel.battleFields(battle).isEmpty();
        if (!hasBattle) {
            headerRow.setVisibility(GONE);
            natureRow.setVisibility(GONE);
            bodyRow.setVisibility(GONE);
            emptyView.setVisibility(VISIBLE);
            if (!badgeSignature.isEmpty()) {
                badgesRow.removeAllViews();
                badgeSignature = "";
            }
            return;
        }
        emptyView.setVisibility(GONE);
        headerRow.setVisibility(VISIBLE);
        natureRow.setVisibility(VISIBLE);
        bodyRow.setVisibility(VISIBLE);
        applyTextPalette();

        String displayName = !battle.name.isEmpty() ? battle.name : battle.guardName;
        nameText.setText(displayName);

        String gender = NearbyOverlayModel.battleGenderText(battle.gender);
        genderText.setText(gender);
        genderText.setVisibility(gender.isEmpty() ? GONE : VISIBLE);
        if ("公".equals(battle.gender) || "♂".equals(gender)) {
            genderText.setTextColor(lightTheme ? 0xFF2563EB : COLOR_GENDER_MALE);
        } else if ("母".equals(battle.gender) || "♀".equals(gender)) {
            genderText.setTextColor(lightTheme ? 0xFFDB2777 : COLOR_GENDER_FEMALE);
        } else {
            genderText.setTextColor(COLOR_MUTED);
        }

        if (battle.level > 0) {
            levelText.setText("Lv." + battle.level);
            levelText.setVisibility(VISIBLE);
        } else {
            levelText.setText("");
            levelText.setVisibility(GONE);
        }
        hitBadge.setVisibility(hit ? VISIBLE : GONE);

        // 名字前放特性徽章（异色/奇异/污染/炫彩）与体型徽章（大块头/小不点）；声音不在这里重复。
        List<NearbyOverlayModel.BattleBadge> badges = new ArrayList<>();
        for (NearbyOverlayModel.BattleBadge badge : NearbyOverlayModel.battleBadges(battle)) {
            if (NearbyOverlayModel.isBattleHeaderBadgeTone(badge.tone)) badges.add(badge);
        }
        StringBuilder signature = new StringBuilder();
        for (NearbyOverlayModel.BattleBadge badge : badges) {
            signature.append(badge.tone).append(':').append(badge.label).append('|');
        }
        String nextSignature = signature.toString();
        if (!nextSignature.equals(badgeSignature)) {
            badgesRow.removeAllViews();
            for (NearbyOverlayModel.BattleBadge badge : badges) {
                TextView chip = badgeView(badge);
                LinearLayout.LayoutParams badgeParams = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                if (badgesRow.getChildCount() > 0) badgeParams.leftMargin = dp(3);
                badgesRow.addView(chip, badgeParams);
            }
            badgeSignature = nextSignature;
        }
        badgesRow.setVisibility(badges.isEmpty() ? GONE : VISIBLE);

        natureText.setText(NearbyOverlayModel.battleNatureText(battle));
        String plus = NearbyOverlayModel.battleNaturePlus(battle);
        naturePlusText.setText(coloredArrow(plus, lightTheme ? 0xFF16A34A : COLOR_PLUS));
        naturePlusText.setVisibility(plus.isEmpty() ? GONE : VISIBLE);
        String minus = NearbyOverlayModel.battleNatureMinus(battle);
        natureMinusText.setText(coloredArrow(minus, lightTheme ? 0xFFDC2626 : COLOR_MINUS));
        natureMinusText.setVisibility(minus.isEmpty() ? GONE : VISIBLE);
        voiceText.setText("声音 " + NearbyOverlayModel.battleVoiceValueText(battle.voiceDb));
        applyVoiceHighlight(NearbyOverlayModel.battleVoiceHighlightLevel(battle.voiceDb));

        weightText.setText("体重 " + NearbyOverlayModel.battleWeightValue(battle));
        heightText.setText("身高 " + NearbyOverlayModel.battleHeightValue(battle));
        applyBodyHighlight(NearbyOverlayModel.battleHasBodyHighlight(battle));
    }

    /**
     * 外观：浅色 / 深色 / 跟随系统 + 大小（紧凑 / 标准 / 宽松）。
     * 透明度由外层 {@link HudBackdropDrawable} 控制背景，正文保持清晰不降 alpha。
     * 传 null 用深色标准默认；每次 render 由控制器在 bind 前调用。
     */
    void applyAppearance(JSONObject appearance) {
        String theme = appearance == null ? "dark" : appearance.optString("theme", "dark");
        boolean light = "light".equals(theme);
        if ("system".equals(theme)) {
            int night = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            light = night != Configuration.UI_MODE_NIGHT_YES;
        }
        lightTheme = light;
        String size = appearance == null ? "standard" : appearance.optString("size", "standard");
        float nextScale = "compact".equals(size) ? 0.90f : "relaxed".equals(size) ? 1.12f : 1f;
        if (Math.abs(sizeScale - nextScale) > 0.001f) {
            sizeScale = nextScale;
            applySizeScale();
        }
        setAlpha(1f);
        applyTextPalette();
    }

    private void applySizeScale() {
        nameText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f * sizeScale);
        genderText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f * sizeScale);
        levelText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f * sizeScale);
        hitBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 9f * sizeScale);
        natureText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f * sizeScale);
        naturePlusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f * sizeScale);
        natureMinusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f * sizeScale);
        voiceText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f * sizeScale);
        weightText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f * sizeScale);
        heightText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f * sizeScale);
        emptyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f * sizeScale);
        LayoutParams natureParams = (LayoutParams) natureRow.getLayoutParams();
        if (natureParams != null) {
            natureParams.topMargin = dp(Math.max(3, Math.round(5 * sizeScale)));
            natureRow.setLayoutParams(natureParams);
        }
        LayoutParams bodyParams = (LayoutParams) bodyRow.getLayoutParams();
        if (bodyParams != null) {
            bodyParams.topMargin = dp(Math.max(2, Math.round(3 * sizeScale)));
            bodyRow.setLayoutParams(bodyParams);
        }
    }

    private void applyTextPalette() {
        int primary = lightTheme ? 0xFF0F172A : 0xFFF8FAFC;
        int body = bodyColor();
        int muted = lightTheme ? 0xFF64748B : COLOR_MUTED;
        nameText.setTextColor(primary);
        natureText.setTextColor(primary);
        levelText.setTextColor(muted);
        voiceText.setTextColor(body);
        voiceText.setTypeface(Typeface.DEFAULT);
        weightText.setTextColor(body);
        weightText.setTypeface(Typeface.DEFAULT);
        heightText.setTextColor(body);
        heightText.setTypeface(Typeface.DEFAULT);
        naturePlusText.setTextColor(body);
        natureMinusText.setTextColor(body);
        emptyView.setTextColor(muted);
    }

    private int bodyColor() {
        return lightTheme ? 0xFF475569 : COLOR_BODY;
    }

    private void applyBodyHighlight(boolean highlighted) {
        if (highlighted) {
            int color = lightTheme ? COLOR_BODY_HIGHLIGHT_LIGHT : COLOR_BODY_HIGHLIGHT_DARK;
            weightText.setTextColor(color);
            weightText.setTypeface(Typeface.DEFAULT_BOLD);
            heightText.setTextColor(color);
            heightText.setTypeface(Typeface.DEFAULT_BOLD);
        } else {
            int color = bodyColor();
            weightText.setTextColor(color);
            weightText.setTypeface(Typeface.DEFAULT);
            heightText.setTextColor(color);
            heightText.setTypeface(Typeface.DEFAULT);
        }
    }

    private void applyVoiceHighlight(int level) {
        if (level >= 2) {
            voiceText.setTextColor(lightTheme ? COLOR_VOICE_100_LIGHT : COLOR_VOICE_100_DARK);
            voiceText.setTypeface(Typeface.DEFAULT_BOLD);
        } else if (level == 1) {
            voiceText.setTextColor(lightTheme ? COLOR_VOICE_96_LIGHT : COLOR_VOICE_96_DARK);
            voiceText.setTypeface(Typeface.DEFAULT_BOLD);
        } else {
            voiceText.setTextColor(bodyColor());
            voiceText.setTypeface(Typeface.DEFAULT);
        }
    }

    /** 增益 / 减益文字本身保持正文色，只给最后一位箭头（↑ / ↓）上色。 */
    private static CharSequence coloredArrow(String modifier, int arrowColor) {
        SpannableStringBuilder styled = new SpannableStringBuilder(modifier);
        if (modifier != null && !modifier.isEmpty()) {
            int arrow = modifier.length() - 1;
            char last = modifier.charAt(arrow);
            if (last == '↑' || last == '↓') {
                styled.setSpan(
                    new ForegroundColorSpan(arrowColor),
                    arrow,
                    modifier.length(),
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
        }
        return styled;
    }

    private TextView bodyValue() {
        TextView view = new TextView(getContext());
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        view.setTextColor(COLOR_BODY);
        view.setIncludeFontPadding(false);
        view.setSingleLine(true);
        view.setEllipsize(TextUtils.TruncateAt.END);
        view.setFontFeatureSettings("tnum");
        return view;
    }

    private TextView badgeView(NearbyOverlayModel.BattleBadge badge) {
        TextView chip = new TextView(getContext());
        chip.setText(badge.label);
        chip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 9.5f);
        chip.setTextColor(0xFFFFFFFF);
        chip.setTypeface(Typeface.DEFAULT_BOLD);
        chip.setIncludeFontPadding(false);
        chip.setSingleLine(true);
        chip.setGravity(Gravity.CENTER);
        chip.setPadding(dp(4), dp(1), dp(4), dp(2));
        GradientDrawable background = new GradientDrawable();
        background.setColor(badgeColor(badge.tone));
        background.setCornerRadius(dpF(4));
        chip.setBackground(background);
        return chip;
    }

    private static int badgeColor(String tone) {
        if ("shiny".equals(tone)) return 0xE6D97706;
        if ("exotic".equals(tone)) return 0xE6DB2777;
        if ("pollution".equals(tone)) return 0xE69333EA;
        if ("colorful".equals(tone)) return 0xE60891B2;
        if ("body".equals(tone)) return 0xF2EA580C;
        if ("voice".equals(tone)) return 0xE62563EB;
        return 0xFF28344A;
    }

    private int dp(int value) {
        return Math.round(dpF(value));
    }

    private float dpF(float value) {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics());
    }
}
