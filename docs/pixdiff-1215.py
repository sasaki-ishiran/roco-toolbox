from PIL import Image, ImageChops
import sys, os

pairs = [
    ("crop-before-footer.png", "crop-after-footer.png"),
    ("crop-before-card.png", "crop-after-card.png"),
    ("before-1180-collection.png", "after-1180-collection.png"),
    ("before-390-mother.png", "after-390-mother.png"),
    ("before-1180-mother.png", "after-1180-mother.png"),
]
base = r"D:\Code\roco-toolbox-clone\docs\pr\cards-typography-1215"
for a, b in pairs:
    pa, pb = os.path.join(base, a), os.path.join(base, b)
    if not (os.path.exists(pa) and os.path.exists(pb)):
        print(f"{a}: missing")
        continue
    ia, ib = Image.open(pa).convert("RGB"), Image.open(pb).convert("RGB")
    if ia.size != ib.size:
        print(f"{a} vs {b}: size {ia.size} != {ib.size}")
        continue
    diff = ImageChops.difference(ia, ib)
    bbox = diff.getbbox()
    # 统计有明显差异的像素占比（单通道差 >= 8）
    hist = diff.convert("L").point(lambda v: 255 if v >= 8 else 0)
    changed = sum(1 for p in hist.getdata() if p)
    total = ia.size[0] * ia.size[1]
    print(f"{a}: diffPixels={changed}/{total} ({changed/total*100:.2f}%) bbox={bbox}")
