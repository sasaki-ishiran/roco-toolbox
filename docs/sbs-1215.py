from PIL import Image, ImageDraw
import os

base = r"D:\Code\roco-toolbox-clone\docs\pr\cards-typography-1215"

def side_by_side(name, before, after, label_b, label_a, pad=12, scale=1.0):
    pb, pa = os.path.join(base, before), os.path.join(base, after)
    ib, ia = Image.open(pb).convert("RGB"), Image.open(pa).convert("RGB")
    if scale != 1.0:
        ib = ib.resize((int(ib.width * scale), int(ib.height * scale)), Image.LANCZOS)
        ia = ia.resize((int(ia.width * scale), int(ia.height * scale)), Image.LANCZOS)
    head = 34
    w = ib.width + ia.width + pad * 3
    h = max(ib.height, ia.height) + head + pad * 2
    canvas = Image.new("RGB", (w, h), (246, 247, 249))
    d = ImageDraw.Draw(canvas)
    d.text((pad, 10), label_b, fill=(185, 28, 28))
    d.text((pad * 2 + ib.width, 10), label_a, fill=(5, 122, 85))
    canvas.paste(ib, (pad, head))
    canvas.paste(ia, (pad * 2 + ib.width, head))
    d.line([(pad * 2 + ib.width - pad // 2, 0), (pad * 2 + ib.width - pad // 2, h)], fill=(200, 200, 200), width=2)
    out = os.path.join(base, name)
    canvas.save(out)
    print(f"{name}: {canvas.width}x{canvas.height}")

side_by_side("compare-390-mother.png", "before-390-mother.png", "after-390-mother.png",
             "BEFORE  390x844 母本卡 4 列/89px", "AFTER  390x844 母本卡 7 列/49px", scale=0.75)
side_by_side("compare-1180-mother.png", "before-1180-mother.png", "after-1180-mother.png",
             "BEFORE  1180x820 母本卡 8 列/43px", "AFTER  1180x820 母本卡 7 列/49px", scale=1.0)
side_by_side("compare-1280-inventory.png", "before-1180-collection.png", "after-1180-collection.png",
             "BEFORE  精灵背包卡", "AFTER  精灵背包卡", scale=1.0)
side_by_side("compare-card-footer.png", "crop-before-footer.png", "crop-after-footer.png",
             "BEFORE  主号·盒子01  9.5px / 对比 4.36", "AFTER  10px / 对比 6.94", scale=1.0)
side_by_side("compare-card.png", "crop-before-card.png", "crop-after-card.png",
             "BEFORE  单卡 4x", "AFTER  单卡 4x", scale=1.0)
side_by_side("compare-375-swap.png", "before-375-swap.png", "after-375-swap.png",
             "BEFORE  375x812 配窝/计划收集", "AFTER  375x812 配窝/计划收集", scale=0.62)
