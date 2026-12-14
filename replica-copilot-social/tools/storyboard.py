# Storyboard check: crops each shot's first and last camera region from the captures, at the window's 1.6:1 shape.
import os, sys
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.dirname(__file__))
from clips import CLIPS
UI = CAP = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "ui") + "/"
OUT = sys.argv[1] if len(sys.argv) > 1 else "storyboard"
os.makedirs(OUT, exist_ok=True)
AR = 1.6
F = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 15)
cache = {}
def img(n):
    if n not in cache:
        p = CAP + n + ".png" if os.path.exists(CAP + n + ".png") else UI + n + ".png"
        cache[n] = Image.open(p).convert("RGB")
    return cache[n]
def css_h(name):
    W, H = img(name).size
    return 1280 * H / W
def clamp(r, name=None):
    x, y, w = r; h = w / AR
    return (max(0, min(1280 - w, x)), max(0, min((css_h(name) if name else 720) - h, y)), w)
def shrink(r, k=0.95):
    x, y, w = r; h = w / AR
    return (x + w * (1 - k) / 2, y + h * (1 - k) / 2, w * k)
def crop(name, r, marks, TW=320):
    x, y, w = clamp(r, name); h = w / AR
    k = img(name).size[0] / 1280
    c = img(name).crop((int(x * k), int(y * k), int((x + w) * k), int((y + h) * k))).resize((TW, int(TW / AR)))
    d = ImageDraw.Draw(c); s = TW / w
    for kind, m in marks:
        if kind == "hl":
            hx, hy, hw, hh = m[:4]
            d.rectangle([(hx - x) * s, (hy - y) * s, (hx + hw - x) * s, (hy + hh - y) * s], outline=(37, 139, 72), width=2)
        else:
            cx, cy = m
            d.ellipse([(cx - x) * s - 5, (cy - y) * s - 5, (cx - x) * s + 5, (cy - y) * s + 5], outline=(209, 52, 76), width=3)
    d.text((4, 2), f"{name} s={768 / w:.2f}", fill=(209, 52, 76), font=F)
    return c
pages = [CLIPS[i:i + 2] for i in range(0, len(CLIPS), 2)]
for pi, page in enumerate(pages):
    rows = []
    for clip in page:
        for bi, beat in enumerate(clip["beats"]):
            for si, sh in enumerate(beat["shots"]):
                marks = [("hl", h) for h in sh["hl"]] + [("cur", c["to"]) for c in sh["cur"]]
                a = sh["a"]; b = sh["b"] or shrink(a)
                ims = [crop(sh["img"], a, marks), crop(sh["img"], b, marks)]
                for sw, _ in sh["swap"]:
                    ims.append(crop(sw, b, marks))
                rows.append((f'{clip["id"]} b{bi}.{si}: {beat["line"]} [{beat["label"]}]', ims))
    W = 320 * 3 + 40
    H = sum(200 + 22 for _ in rows)
    sheet = Image.new("RGB", (W, H), "white"); d = ImageDraw.Draw(sheet); y = 0
    for txt, ims in rows:
        d.text((4, y + 3), txt, fill="black", font=F)
        for i, im in enumerate(ims[:3]):
            sheet.paste(im, (i * 330, y + 22))
        y += 222
    sheet.save(f"{OUT}/sb{pi:02d}.jpg", quality=78)
    print("sheet", pi, len(rows))
