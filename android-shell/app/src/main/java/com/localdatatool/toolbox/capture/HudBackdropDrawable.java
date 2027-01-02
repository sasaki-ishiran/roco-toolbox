package com.localdatatool.toolbox.capture;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;

/**
 * 2027-01-01 HUD 背景优化：深蓝紫渐变 + 底部柔和云朵 + 很淡的星点。
 *
 * <p>纯 Canvas 绘制，不依赖外部图片资源（因无原图，云朵冰淇淋图标先不做；
 * 背景只用几何渐变/云团，不假造官方图标）。顶部/底部圆角可分别设置：
 * 面板上方命中区与下方列表连在一起时底部保持直角，兜底卡四角同圆。</p>
 */
final class HudBackdropDrawable extends Drawable {

    private float topRadius;
    private float bottomRadius;
    private boolean lightPalette = false;
    private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint cloudPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint starPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path clipPath = new Path();
    private final RectF bounds = new RectF();
    private final float[] radii = new float[8];
    private LinearGradient gradient;

    HudBackdropDrawable(
            float topRadiusPx,
            float bottomRadiusPx,
            float strokeWidthPx,
            int strokeColor) {
        topRadius = topRadiusPx;
        bottomRadius = bottomRadiusPx;
        fillPaint.setStyle(Paint.Style.FILL);
        strokePaint.setStyle(Paint.Style.STROKE);
        cloudPaint.setStyle(Paint.Style.FILL);
        cloudPaint.setColor(0x13FFFFFF);
        starPaint.setStyle(Paint.Style.FILL);
        starPaint.setColor(0x24FFFFFF);
        setStroke(strokeWidthPx, strokeColor);
    }

    void setStroke(float widthPx, int color) {
        strokePaint.setStrokeWidth(widthPx);
        strokePaint.setColor(color);
        invalidateSelf();
    }

    /** 主题切换：浅色 / 深色两套渐变与云团。 */
    void setLightPalette(boolean light) {
        if (lightPalette == light) return;
        lightPalette = light;
        cloudPaint.setColor(light ? 0x0D6366F1 : 0x13FFFFFF);
        starPaint.setColor(light ? 0x248187F8 : 0x24FFFFFF);
        rebuildGradient();
        invalidateSelf();
    }

    /** 透明度只作用在背景渐变与云团/星点上，正文仍以便于辨认的不透明度绘制。 */
    void setBackgroundOpacity(float factor) {
        float clamped = Math.max(0.45f, Math.min(1f, factor));
        fillPaint.setAlpha(Math.round(255f * clamped));
        cloudPaint.setAlpha(Math.round(0x13 * clamped));
        starPaint.setAlpha(Math.round(0x24 * clamped));
        invalidateSelf();
    }

    void setRadii(float top, float bottom) {
        topRadius = top;
        bottomRadius = bottom;
        applyRadii();
        invalidateSelf();
    }

    private void applyRadii() {
        radii[0] = topRadius;
        radii[1] = topRadius;
        radii[2] = topRadius;
        radii[3] = topRadius;
        radii[4] = bottomRadius;
        radii[5] = bottomRadius;
        radii[6] = bottomRadius;
        radii[7] = bottomRadius;
    }

    private void rebuildGradient() {
        float w = Math.max(1f, bounds.width());
        float h = Math.max(1f, bounds.height());
        int[] colors = lightPalette
            ? new int[] { 0xF7FFFFFF, 0xF7F8FAFF, 0xF7EEF2FF }
            : new int[] { 0xF02C2858, 0xF01C223C, 0xF0111628 };
        gradient = new LinearGradient(0f, 0f, w, h, colors,
            new float[] { 0f, 0.55f, 1f }, Shader.TileMode.CLAMP);
    }

    @Override
    public void onBoundsChange(Rect r) {
        bounds.set(0f, 0f, r.width(), r.height());
        applyRadii();
        rebuildGradient();
    }

    @Override
    public void draw(Canvas canvas) {
        if (gradient == null) return;
        Rect outer = getBounds();
        float w = bounds.width();
        float h = bounds.height();
        if (w <= 0f || h <= 0f) return;
        canvas.save();
        canvas.translate(outer.left, outer.top);

        clipPath.reset();
        clipPath.addRoundRect(bounds, radii, Path.Direction.CW);
        canvas.save();
        canvas.clipPath(clipPath);

        fillPaint.setShader(gradient);
        canvas.drawRect(bounds, fillPaint);

        // 右下柔和云团（很淡，不抢正文）；全部裁在圆角内。
        canvas.drawCircle(w * 0.90f, h * 1.18f, w * 0.19f, cloudPaint);
        canvas.drawCircle(w * 0.72f, h * 1.34f, w * 0.22f, cloudPaint);
        canvas.drawCircle(w * 0.54f, h * 1.46f, w * 0.18f, cloudPaint);
        // 左上到右上的少量星点。
        float dot = Math.max(1.2f, h * 0.028f);
        canvas.drawCircle(w * 0.91f, h * 0.24f, dot, starPaint);
        canvas.drawCircle(w * 0.84f, h * 0.13f, dot * 0.65f, starPaint);
        canvas.drawCircle(w * 0.96f, h * 0.52f, dot * 0.55f, starPaint);
        canvas.restore();

        canvas.drawPath(clipPath, strokePaint);
        canvas.restore();
    }

    @Override
    public void setAlpha(int alpha) {
        // 颜色本身带透明度；不单独调 alpha（调用方固定配色）。
    }

    @Override
    public void setColorFilter(ColorFilter colorFilter) {
        fillPaint.setColorFilter(colorFilter);
        cloudPaint.setColorFilter(colorFilter);
        starPaint.setColorFilter(colorFilter);
        invalidateSelf();
    }

    @Override
    public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }
}
