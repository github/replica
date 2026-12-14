"""Measures every rendered clip (length, frames, first frame, loudness, true peak) and makes review sheets.

python3 tools/verify.py [sheet-dir]. Prints a Markdown table for REVIEW.md, writes covers.jpg (every clip's first frame)
and one strip per clip (a frame from each beat and the end card) to the sheet directory (default: deliver/sheets).
"""
import json, os, re, subprocess, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from clips import CLIPS  # noqa: E402

BAR = 240 / 132
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "deliver", "sheets")
os.makedirs(OUT, exist_ok=True)
slots = json.load(open(os.path.join(ROOT, "slots.json")))["clips"]


def probe(p):
    j = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,nb_frames,width,height:format=duration",
                                   "-of", "json", p], capture_output=True, text=True).stdout)
    v = [s for s in j["streams"] if s["codec_type"] == "video"][0]
    a = [s for s in j["streams"] if s["codec_type"] == "audio"]
    return float(j["format"]["duration"]), int(v["nb_frames"]), f'{v["width"]}x{v["height"]}', bool(a)


def loud(p):
    e = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", p, "-af", "ebur128=peak=true", "-f", "null", "-"],
                       capture_output=True, text=True).stderr
    i = float(re.findall(r"I:\s+(-?[\d.]+) LUFS", e)[-1])
    tp = float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", e)[-1])
    return i, tp


def first_frame_diff(p):
    """Mean grey difference between frames 0 and 1. A clip that opens on the end of the clip before it (or on an
    empty window) jumps here; a clean open differs by well under 1."""
    tmp = os.path.join(OUT, "_f%d.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", p, "-vf", "select=lte(n\\,1)", "-vsync", "0", "-frames:v", "2", tmp], check=True)
    a, b = (Image.open(tmp % k).convert("L") for k in (1, 2))
    d = sum(abs(x - y) for x, y in zip(a.getdata(), b.getdata())) / (a.size[0] * a.size[1])
    for k in (1, 2):
        os.remove(tmp % k)
    return d


def frame(p, t, w=None):
    tmp = os.path.join(OUT, "_f.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", p, "-frames:v", "1", tmp], check=True)
    im = Image.open(tmp).convert("RGB")
    return im.resize((w, int(w * im.size[1] / im.size[0]))) if w else im


rows, covers = [], []
for c, s in zip(CLIPS, slots):
    p = os.path.join(ROOT, "deliver", "clips", c["id"] + ".mp4")
    if not os.path.exists(p):
        rows.append(f"| {c['id']} | missing | | | | | | CHECK |")
        continue
    dur, n, size, has_a = probe(p)
    i, tp = loud(p)
    ff = first_frame_diff(p)
    ok = n == s["frames"] and size == "1080x1920" and has_a and ff < 1 and -16 <= i <= -13 and tp <= -1
    rows.append(f"| {c['id']} | {dur:.3f} s | {n} / {s['frames']} | {size} | {ff:.2f} | {i:.1f} LUFS | {tp:.1f} dBTP | {'pass' if ok else 'CHECK'} |")
    covers.append(frame(p, 0, 216))
    ts, t = [], 0.0
    for b in c["beats"]:
        d = b["bars"] * BAR
        ts.append(t + min(2.4, d * 0.75))
        t += d
    ts.append(dur - 0.05)
    strip = [frame(p, x, 216) for x in ts]
    S = Image.new("RGB", (216 * len(strip), strip[0].size[1]), "white")
    for k, im in enumerate(strip):
        S.paste(im, (216 * k, 0))
    S.save(os.path.join(OUT, f"strip-{c['id']}.jpg"), quality=85)

if covers:
    per = 10
    C = Image.new("RGB", (216 * per, covers[0].size[1] * ((len(covers) + per - 1) // per)), "white")
    for k, im in enumerate(covers):
        C.paste(im, (216 * (k % per), im.size[1] * (k // per)))
    C.save(os.path.join(OUT, "covers.jpg"), quality=85)
os.remove(os.path.join(OUT, "_f.png")) if os.path.exists(os.path.join(OUT, "_f.png")) else None
print("| Clip | Length | Frames (got / planned) | Size | First frame (diff) | Loudness | True peak | Result |")
print("| --- | --- | --- | --- | --- | --- | --- | --- |")
print("\n".join(rows))
