"""Writes index.html and compositions/clip-XX.html from tools/clips.py, and copies the assets they use.

Run from anywhere: python3 tools/build.py. It reads the captures in assets/ui (and, on the first run, copies any it
lacks from the film's assets/ui or from CAPTURES), then writes one sub-composition per clip and an index.html that
mounts all twenty back to back, each with its own slice of the music. Render one clip with its slot from slots.json.
"""

import html
import json
import math
import os
import shutil
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from clips import CLIPS, PR_CARD  # noqa: E402

FILM = os.path.join(os.path.dirname(ROOT), "replica-copilot-film")
CAPTURES = os.environ.get("CAPTURES", os.path.join(HERE, "capture", "out"))  # where tools/capture writes

FPS = 30
BAR = 240 / 132  # one 4/4 bar at 132 bpm
DROPS = {1: 21.788, 2: 76.348}  # where each drop starts in orbis-cut.flac, on a downbeat
MUSIC_VOL = 0.6  # measured: either drop sits near -9.8 LUFS, so about -14 LUFS here
CLICK_VOL = 0.5
CTA_BARS = 3

W, H = 1080, 1920
WIN = dict(x=120, y=360, w=768, h=480)  # inside every platform's safe area
AR = WIN["w"] / WIN["h"]
CUR = 40  # cursor size on screen, px

GREEN, CORAL, INK, GREY = "#258b48", "#d1344c", "#1f2328", "#59636e"


def rnd(v, n=4):
    return float(f"{v:.{n}f}")


def frames_up(sec):
    return math.ceil(sec * FPS - 1e-6)


def at(frame):
    """Frame's start time, rounded down to 4 decimals. The renderer snaps --start to round(s * FPS) and draws that
    frame at exactly frame / FPS, so a clip written later than that (265.7667 for 265.766666...) would not be on yet
    and its first frame would show the clip before it."""
    return frame * 10000 // FPS / 10000


# ---------------------------------------------------------------- assets

def used_images():
    names = []
    for c in CLIPS:
        for b in c["beats"]:
            for s in b["shots"]:
                for n in [s["img"]] + [n for n, _ in s["swap"]]:
                    if n not in names:
                        names.append(n)
    return names


def copy_assets():
    ui = os.path.join(ROOT, "assets", "ui")
    os.makedirs(ui, exist_ok=True)
    for n in used_images():
        dst = os.path.join(ui, n + ".png")
        if os.path.exists(dst):
            continue
        for src in (os.path.join(CAPTURES, n + ".png"), os.path.join(FILM, "assets", "ui", n + ".png")):
            if os.path.exists(src):
                shutil.copy2(src, dst)
                break
        else:
            sys.exit(f"missing capture: {n}")
    for sub, files in (("fonts", ["mona-sans.woff2", "OFL-mona-sans.txt"]), ("audio", ["click.mp3", "click-soft.mp3", "orbis-cut.flac"])):
        os.makedirs(os.path.join(ROOT, "assets", sub), exist_ok=True)
        for f in files:
            dst = os.path.join(ROOT, "assets", sub, f)
            if not os.path.exists(dst):
                shutil.copy2(os.path.join(FILM, "assets", sub, f), dst)


SIZES = {}


def css_h(name):
    if name not in SIZES:
        w, h = Image.open(os.path.join(ROOT, "assets", "ui", name + ".png")).size
        SIZES[name] = 1280 * h / w
    return SIZES[name]


# ---------------------------------------------------------------- camera maths

def clamp(r, name):
    x, y, w = r
    h = w / AR
    return (max(0, min(1280 - w, x)), max(0, min(css_h(name) - h, y)), w)


def shrink(r, k=0.95):
    x, y, w = r
    h = w / AR
    return (x + w * (1 - k) / 2, y + h * (1 - k) / 2, w * k)


def cam(r):
    x, y, w = r
    s = WIN["w"] / w
    return dict(x=rnd(-x * s, 2), y=rnd(-y * s, 2), scale=rnd(s, 5))


# ---------------------------------------------------------------- one clip

STYLE = """@font-face{font-family:'Mona Sans';src:url('assets/fonts/mona-sans.woff2') format('woff2');font-weight:200 900;font-stretch:75%% 125%%;}
#root{position:absolute;inset:0;overflow:hidden;font-family:'Mona Sans',sans-serif;color:%(ink)s;background:#f4f4f2}
.field{position:absolute;left:0;top:0;width:1080px;height:1920px;image-rendering:pixelated}
.brand{position:absolute;left:120px;top:294px;font-size:30px;line-height:40px;font-weight:600;letter-spacing:-.01em;white-space:nowrap}
.brand .x{font-weight:400;color:#6e7781;margin:0 .14em}
.stage{position:absolute;right:192px;top:292px;height:46px;padding:0 20px;border-radius:23px;box-shadow:inset 0 0 0 1.5px #d1d9e0;background:#fff;font-size:28px;line-height:46px;font-weight:500;color:%(grey)s;white-space:nowrap}
.win{position:absolute;left:%(wx)dpx;top:%(wy)dpx;width:%(ww)dpx;height:%(wh)dpx;border-radius:16px;overflow:hidden;background:#fff;box-shadow:0 0 0 1px #d1d9e0,0 24px 60px rgba(31,35,40,.14)}
.cam{position:absolute;left:0;top:0;width:1280px;height:720px;transform-origin:0 0}
.cam img{position:absolute;left:0;top:0;width:1280px;display:block}
.hl{position:absolute;left:0;top:0;border-style:solid;border-color:color-mix(in srgb,%(green)s 55%%,transparent);background:color-mix(in srgb,%(green)s 6%%,transparent);opacity:0}
.cur{position:absolute;left:0;top:0;opacity:0}
.cur svg{display:block;width:100%%;height:100%%}
/* Under the window (below y 840) TikTok's buttons start at x 780, so captions stay 660 wide; 66 px keeps every one to
   three lines. On the end card, the credit line (661 px of text) ends above y 840. */
.lab{position:absolute;left:120px;top:862px;font-size:34px;line-height:44px;font-weight:500;color:%(grey)s;white-space:nowrap;padding-left:32px;opacity:0}
.lab::before{content:"";position:absolute;left:0;top:13px;width:18px;height:18px;background:%(grey)s}
.line{position:absolute;left:120px;top:930px;width:660px;font-size:66px;line-height:1.1;font-weight:600;letter-spacing:-.02em;text-wrap:balance;opacity:0}
.line .w{display:inline-block}
.line.hook{opacity:1}
.line.in .w{opacity:0}
.lab.first{opacity:1}
.pr{position:absolute;left:%(wx)dpx;top:%(wy)dpx;width:%(ww)dpx;height:%(wh)dpx;padding:34px 40px;border-radius:16px;background:#fff;box-shadow:0 0 0 1px #d1d9e0,0 24px 60px rgba(31,35,40,.14);opacity:0}
.pr .k{font-size:28px;font-weight:600;color:%(grey)s}
.pr .row{margin-top:24px;padding-left:20px;border-left:3px solid color-mix(in srgb,%(green)s 45%%,transparent);opacity:0}
.pr .row b{font-size:40px;line-height:1.1;font-weight:600;letter-spacing:-.01em}
.pr .row code{margin-left:16px;font-family:ui-monospace,'DejaVu Sans Mono',monospace;font-size:28px;color:%(grey)s}
.pr .row i{display:block;margin-top:6px;font-style:normal;font-size:28px;line-height:1.25;color:%(grey)s}
.cta{position:absolute;left:120px;top:0;width:768px;opacity:0}
.cta .hero{position:absolute;left:0;font-size:76px;line-height:1;font-weight:600;letter-spacing:-.03em;white-space:nowrap}
.cta .hero .x{font-weight:400;color:#6e7781;margin-left:.16em}
.cta .ch,.cta .wd{display:inline-block;opacity:0}
.cta .mark{position:absolute;left:0;top:440px;width:88px;height:88px;opacity:0}
.cta .l1{position:absolute;left:0;top:780px;width:768px;font-size:44px;line-height:1.15;font-weight:500;letter-spacing:-.02em}
.cta .l2{position:absolute;left:0;top:850px;width:640px;font-size:40px;line-height:1.25;font-weight:400;letter-spacing:-.01em;color:#424a53;text-wrap:balance}
.cta .url{position:absolute;left:0;top:1022px;font-size:44px;line-height:1.2;font-weight:600;letter-spacing:-.01em;color:#1a7f37;white-space:nowrap;clip-path:inset(0%% 100%% -30%% 0%%)}
.cta .rule{position:absolute;left:0;top:60px;width:100%%;height:3px;background:color-mix(in srgb,#1a7f37 55%%,transparent);transform-origin:0 50%%;transform:scaleX(0)}
""" % dict(ink=INK, grey=GREY, green=GREEN, wx=WIN["x"], wy=WIN["y"], ww=WIN["w"], wh=WIN["h"])

# GitHub's mark (Primer Octicons mark-github), unmodified and in ink, as on the film's end card.
GITHUB_MARK = (
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="%s" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>'
    % INK
)

CURSOR_SVG = (
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2.5v16.6l4.3-4 2.7 6.2 3-1.3-2.7-6.1h5.9z" '
    'fill="#1f2328" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/></svg>'
)

# Port of Replica's AsciiGradient (MIT), as in the film's ground: an 8x8 Bayer dither of square 12 px cells, here two
# bands (above the brand line, and a low one under the platforms' own captions) whose edge waves with the clip's own time, so any frame draws alone.
# Coral is the open question in the hook; it wipes to green, answered, as the second beat lands.
DITHER = """
    const CORAL = [[209, 52, 76], [255, 122, 138]], GREEN = [[37, 139, 72], [71, 185, 102]];
    const smooth = (t) => t * t * (3 - 2 * t), clamp = (t) => Math.max(0, Math.min(1, t));
    const bayer = (cx, cy) => { let r = 0; for (let b = 0; b < 3; b++) { const p = (cx >> b) & 1, q = (cy >> b) & 1; r = r * 4 + 2 * (p ^ q) + p; } return (r + 0.5) / 64; };
    const fc = document.getElementById("%(id)s-field"), fx = fc.getContext("2d"), img = fx.createImageData(90, 160);
    const field = { t: 0 };
    const draw = () => {
      const t = field.t, colour = smooth(clamp((t - %(wipe)s) / 0.9)), d = img.data;
      for (let y = 0; y < 160; y++) for (let x = 0; x < 90; x++) {
        const o = (y * 90 + x) * 4, py = y * 12 + 6, u = x / 90;
        const wave = Math.sin(u * Math.PI * 2 + 0.4 + t * 0.35) * 0.05 + Math.sin(u * Math.PI * 5 + 0.7 - t * 0.27) * 0.025;
        const top = (244 - py) / 230 + wave, bottom = ((py - 1610) / 310) * 0.8 + wave;
        const v = Math.max(top, bottom);
        if (smooth(clamp(v / 0.95)) <= bayer(x, y)) { d[o + 3] = 0; continue; }
        const wipe = smooth(clamp((u - (1.08 - colour * 1.3)) / 0.08));
        const pal = wipe > bayer(x + 6, y + 1) ? GREEN : CORAL;
        const rgb = pal[smooth(clamp((v - 0.62) / 0.2)) > bayer(x + 3, y + 5) ? 0 : 1];
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
      }
      fx.putImageData(img, 0, 0);
    };
"""


def words(text, cls="w"):
    return " ".join(f'<span class="{cls}">{html.escape(w)}</span>' for w in text.split())


def build_clip(n, c):
    cid = f"c{n:02d}"
    beats = c["beats"]
    starts, t = [], 0.0
    for b in beats:
        starts.append(t)
        t += b["bars"] * BAR
    cta = t
    cta_bars = c.get("cta_bars", CTA_BARS)
    dur = frames_up(cta + cta_bars * BAR) / FPS

    body, js, clicks = [], [], []
    imgs = []  # [name, start, end]
    hl_n = cur_n = 0
    prev_end_r, prev_img = None, None

    def show(name, a, b):
        if imgs and imgs[-1][0] == name and abs(imgs[-1][2] - a) < 1e-6:
            imgs[-1][2] = b
        else:
            imgs.append([name, a, b])

    for bi, b in enumerate(beats):
        bs, bd = starts[bi], b["bars"] * BAR
        total_w = sum(s["w"] for s in b["shots"])
        st = bs
        for s in b["shots"]:
            sd = bd * s["w"] / total_w
            name = s["img"]
            a = clamp(s["a"], name)
            r_b = clamp(s["b"] if s["b"] else shrink(s["a"]), name)
            # images: the shot's own, then its swaps
            seq = [(name, 0.0)] + list(s["swap"])
            for k, (nm, at) in enumerate(seq):
                end = seq[k + 1][1] if k + 1 < len(seq) else sd
                show(nm, st + at, st + end)
            last_img = seq[-1][0]
            # camera: a cut onto a new screen, or a move when the screen carries on from the last shot
            if prev_img == name and prev_end_r is not None:
                mv = min(0.6, sd * 0.35)
                js.append(f'tl.fromTo(C,{json.dumps(cam(prev_end_r))},{{...{json.dumps(cam(a))},duration:{rnd(mv)},ease:"power3.inOut",immediateRender:false}},{rnd(st)});')
                js.append(f'tl.fromTo(C,{json.dumps(cam(a))},{{...{json.dumps(cam(r_b))},duration:{rnd(sd - mv)},ease:"{s["ease"]}",immediateRender:false}},{rnd(st + mv)});')
            else:
                js.append(f'tl.set(C,{json.dumps(cam(a))},{rnd(st)});')
                js.append(f'tl.fromTo(C,{json.dumps(cam(a))},{{...{json.dumps(cam(r_b))},duration:{rnd(sd)},ease:"{s["ease"]}",immediateRender:false}},{rnd(st)});')
            sc = WIN["w"] / a[2]
            # highlights, sized so they read the same at any zoom
            for (hx, hy, hw, hh, at, out) in s["hl"]:
                hid = f"{cid}-h{hl_n}"
                hl_n += 1
                bw, rad = 3 / sc, 8 / sc
                body.append(f'<div id="{hid}" class="hl"></div>')
                js.append(f'tl.set("#{hid}",{{x:{hx},y:{hy},width:{hw},height:{hh},borderWidth:{rnd(bw,3)},borderRadius:{rnd(rad,2)},transformOrigin:"50% 50%"}},0);')
                js.append(f'tl.fromTo("#{hid}",{{opacity:0,scale:1.06}},{{opacity:1,scale:1,duration:.28,ease:"power4.out",immediateRender:false}},{rnd(st + at)});')
                t_out = st + (out if out is not None else sd) - 0.14
                js.append(f'tl.to("#{hid}",{{opacity:0,duration:.12,ease:"power2.in"}},{rnd(t_out)});')
            # cursor: glides in from inside the frame, clicks on arrival
            if s["cur"]:
                kid = f"{cid}-k{cur_n}"
                cur_n += 1
                z = CUR / sc
                tipx, tipy = 5 / 24 * z, 2.5 / 24 * z
                body.append(f'<div id="{kid}" class="cur" data-layout-ignore style="width:{rnd(z,2)}px;height:{rnd(z,2)}px;transform-origin:{rnd(tipx,2)}px {rnd(tipy,2)}px">{CURSOR_SVG}</div>')
                first = s["cur"][0]
                ax, ay, aw = a
                ah = aw / AR
                fx, fy = first["frm"] if first["frm"] else (
                    min(first["to"][0] + 0.3 * aw, ax + aw - 0.06 * aw), min(first["to"][1] + 0.24 * ah, ay + ah - 0.06 * ah))
                px, py = fx, fy
                js.append(f'tl.set("#{kid}",{{x:{rnd(px - tipx,2)},y:{rnd(py - tipy,2)},scale:1}},0);')
                js.append(f'tl.fromTo("#{kid}",{{opacity:0}},{{opacity:1,duration:.15,ease:"power2.out",immediateRender:false}},{rnd(st + 0.04)});')
                for cu in s["cur"]:
                    tx, ty = cu["to"]
                    js.append(f'tl.fromTo("#{kid}",{{x:{rnd(px - tipx,2)},y:{rnd(py - tipy,2)}}},{{x:{rnd(tx - tipx,2)},y:{rnd(ty - tipy,2)},duration:{cu["d"]},ease:"power3.inOut",immediateRender:false}},{rnd(st + cu["at"])});')
                    if cu["click"]:
                        tc = st + cu["at"] + cu["d"]
                        js.append(f'tl.fromTo("#{kid}",{{scale:1}},{{scale:.82,duration:.07,ease:"power2.in",yoyo:true,repeat:1,immediateRender:false}},{rnd(tc)});')
                        clicks.append(rnd(tc))
                    px, py = tx, ty
                js.append(f'tl.to("#{kid}",{{opacity:0,duration:.12,ease:"power2.in"}},{rnd(st + sd - 0.14)});')
            prev_end_r, prev_img = r_b, last_img
            st += sd

    # the last screen stays up while the window leaves for the call to action
    imgs[-1][2] = cta + 0.5
    img_html = []
    for k, (nm, a0, a1) in enumerate(imgs):
        img_html.append(
            f'<img id="{cid}-i{k}" class="clip" data-start="{rnd(a0)}" data-duration="{rnd(a1 - a0)}" data-track-index="1" '
            f'src="assets/ui/{nm}.png" style="height:{rnd(css_h(nm),2)}px" alt="" />'
        )

    # captions, one line per beat; the hook is up from frame 0
    lines = []
    for bi, b in enumerate(beats):
        lid = f"{cid}-t{bi}"
        lines.append(f'<div id="{lid}" class="line {"hook" if bi == 0 else "in"}">{words(b["line"])}</div>')
        bs = starts[bi]
        if bi > 0:
            js.append(f'tl.set("#{lid}",{{opacity:1}},{rnd(bs)});')
            js.append(f'tl.fromTo("#{lid} .w",{{opacity:0,y:10,filter:"blur(6px)"}},{{opacity:1,y:0,filter:"blur(0px)",duration:.16,stagger:.035,ease:"power2.out",immediateRender:false}},{rnd(bs + 0.02)});')
        end = starts[bi + 1] if bi + 1 < len(beats) else cta
        js.append(f'tl.fromTo("#{lid}",{{opacity:1}},{{opacity:0,duration:.12,ease:"power2.in",immediateRender:false}},{rnd(end - 0.13)});')

    # honesty labels: a run of beats with the same label is one label
    runs = []
    for bi, b in enumerate(beats):
        if runs and runs[-1][0] == b["label"]:
            runs[-1][2] = bi
        else:
            runs.append([b["label"], bi, bi])
    labs = []
    for k, (lab, b0, b1) in enumerate(runs):
        lid = f"{cid}-l{k}"
        labs.append(f'<div id="{lid}" class="lab{" first" if k == 0 else ""}">{html.escape(lab)}</div>')
        t0 = starts[b0]
        t1 = starts[b1 + 1] if b1 + 1 < len(beats) else cta
        if k > 0:
            js.append(f'tl.fromTo("#{lid}",{{opacity:0}},{{opacity:1,duration:.15,ease:"power2.out",immediateRender:false}},{rnd(t0)});')
        js.append(f'tl.fromTo("#{lid}",{{opacity:1}},{{opacity:0,duration:.12,ease:"power2.in",immediateRender:false}},{rnd(t1 - 0.13)});')

    # Create PR: what it adds, over the window, never a PR opened
    pr_html = ""
    if c.get("pr_card"):
        p0, p1 = c["pr_card"]
        t0, t1 = starts[p0], starts[p1]
        rows = "".join(
            f'<div id="{cid}-pr{k}" class="row"><b>{html.escape(a)}</b><code>{html.escape(f)}</code><i>{html.escape(d)}</i></div>'
            for k, (a, f, d) in enumerate(PR_CARD["rows"])
        )
        pr_html = f'<div id="{cid}-pr" class="pr"><div class="k">{html.escape(PR_CARD["head"])}</div>{rows}</div>'
        js.append(f'tl.fromTo("#{cid}-pr",{{opacity:0,y:18}},{{opacity:1,y:0,duration:.4,ease:"power3.out",immediateRender:false}},{rnd(t0)});')
        for k in range(len(PR_CARD["rows"])):
            js.append(f'tl.fromTo("#{cid}-pr{k}",{{opacity:0,x:-14}},{{opacity:1,x:0,duration:.3,ease:"power3.out",immediateRender:false}},{rnd(t0 + 0.45 + 0.4 * k)});')
        js.append(f'tl.fromTo("#{cid}-pr",{{opacity:1}},{{opacity:0,duration:.25,ease:"power2.in",immediateRender:false}},{rnd(t1 - 0.25)});')

    # the call to action: the window, captions and brand line leave; the brand, credit and address arrive
    js.append(f'tl.fromTo("#{cid}-win",{{opacity:1,scale:1,transformOrigin:"50% 50%"}},{{opacity:0,scale:.94,y:30,duration:.42,ease:"power3.in",immediateRender:false}},{rnd(cta)});')
    js.append(f'tl.fromTo(["#{cid}-brand","#{cid}-stage"],{{opacity:1}},{{opacity:0,duration:.3,ease:"power2.in",immediateRender:false}},{rnd(cta)});')
    js.append(f'tl.set("#{cid}-cta",{{opacity:1}},{rnd(cta + 0.4)});')
    k0 = cta + 0.42
    js.append(f'tl.fromTo("#{cid}-mark",{{opacity:0,filter:"blur(8px)"}},{{opacity:1,filter:"blur(0px)",duration:.2,ease:"power2.out",immediateRender:false}},{rnd(k0)});')
    js.append(f'tl.fromTo("#{cid}-cta .h1 .ch",{{opacity:0,filter:"blur(6px)"}},{{opacity:1,filter:"blur(0px)",duration:.16,stagger:.06,ease:"power2.out",immediateRender:false}},{rnd(k0)});')
    js.append(f'tl.fromTo("#{cid}-cta .h2 .wd",{{opacity:0,filter:"blur(6px)"}},{{opacity:1,filter:"blur(0px)",duration:.16,stagger:.14,ease:"power2.out",immediateRender:false}},{rnd(k0 + 0.62)});')
    js.append(f'tl.fromTo("#{cid}-cta .l1 .wd",{{opacity:0,filter:"blur(6px)"}},{{opacity:1,filter:"blur(0px)",duration:.14,stagger:.09,ease:"power2.out",immediateRender:false}},{rnd(k0 + 1.25)});')
    js.append(f'tl.fromTo("#{cid}-cta .l2 .wd",{{opacity:0,filter:"blur(6px)"}},{{opacity:1,filter:"blur(0px)",duration:.14,stagger:.07,ease:"power2.out",immediateRender:false}},{rnd(k0 + 1.85)});')
    js.append(f'tl.fromTo("#{cid}-url",{{clipPath:"inset(0% 100% -30% 0%)"}},{{clipPath:"inset(0% 0% -30% 0%)",duration:.6,ease:"power3.inOut",immediateRender:false}},{rnd(k0 + 2.6)});')
    js.append(f'tl.fromTo("#{cid}-rule",{{scaleX:0}},{{scaleX:1,duration:.6,ease:"power3.inOut",immediateRender:false}},{rnd(k0 + 2.75)});')

    hero1 = "".join(f'<span class="ch">{ch}</span>' for ch in "Replica") + '<span class="ch x">×</span>'
    hero2 = words("Agents and Humans", "wd")
    cta_html = (
        f'<div id="{cid}-cta" class="cta">'
        f'<div id="{cid}-mark" class="mark" role="img" aria-label="GitHub">{GITHUB_MARK}</div>'
        f'<div class="hero h1" style="top:552px" aria-label="Replica ×">{hero1}</div>'
        f'<div class="hero h2" style="top:652px">{hero2}</div>'
        f'<div class="l1">{words("Open-sourced by GitHub Design.", "wd")}</div>'
        f'<div class="l2">{words("Your team’s expertise, orchestrated by Copilot.", "wd")}</div>'
        f'<div id="{cid}-url" class="url"><span>replica.agentsandhumans.ai</span><div id="{cid}-rule" class="rule"></div></div>'
        f"</div>"
    )

    wipe = starts[1] if len(starts) > 1 else 0
    script = (
        "\n    const tl = gsap.timeline({ paused: true });\n"
        f'    const C = "#{cid}-cam";\n'
        + DITHER % dict(id=cid, wipe=rnd(wipe))
        + f'    tl.fromTo(field,{{t:0}},{{t:{rnd(dur)},duration:{rnd(dur)},ease:"none",onUpdate:draw}},0);\n    draw();\n'
        + "".join(f"    {j}\n" for j in js)
        + "".join(f'    tl.addLabel("beat-{i}",{rnd(s)});\n' for i, s in enumerate(starts))
        + f'    tl.addLabel("cta",{rnd(cta)});\n'
        + f"    tl.set({{}}, {{}}, {rnd(dur)});\n"
        + f'    window.__timelines["{cid}"] = tl;\n  '
    )
    doc = f"""<template>
  <style>{STYLE}</style>
  <div id="root" data-composition-id="{cid}" data-width="{W}" data-height="{H}">
    <canvas id="{cid}-field" class="field" width="90" height="160" data-layout-ignore></canvas>
    <div id="{cid}-brand" class="brand">Replica<span class="x">×</span>Agents and Humans</div>
    <div id="{cid}-stage" class="stage">{html.escape(c["stage"])}</div>
    <div id="{cid}-win" class="win" data-layout-allow-overflow>
      <div id="{cid}-cam" class="cam">
        {chr(10).join("        " + h if i else h for i, h in enumerate(img_html + body))}
      </div>
    </div>
    {pr_html}
    {chr(10).join("    " + h if i else h for i, h in enumerate(labs))}
    {chr(10).join("    " + h if i else h for i, h in enumerate(lines))}
    {cta_html}
  </div>
  <script>{script}</script>
</template>
"""
    return cid, doc, dur, clicks


def main():
    copy_assets()
    os.makedirs(os.path.join(ROOT, "compositions"), exist_ok=True)
    mounts, audio, slots = [], [], []
    f0 = 0  # whole frames so far: every clip starts on a frame
    sfx = 0
    for n, c in enumerate(CLIPS, 1):
        cid, doc, dur, clicks = build_clip(n, c)
        nf = round(dur * FPS)
        t, t1 = at(f0), at(f0 + nf)
        with open(os.path.join(ROOT, "compositions", f"clip-{n:02d}.html"), "w") as f:
            f.write(doc)
        mounts.append(
            f'<div id="{cid}" data-composition-id="{cid}" data-composition-src="compositions/clip-{n:02d}.html" '
            f'data-start="{t}" data-duration="{rnd(t1 - t)}" data-track-index="1" data-track-kind="graphics" '
            f'data-width="{W}" data-height="{H}"></div>'
        )
        audio.append(
            f'<audio id="music-{n:02d}" class="clip" data-start="{t}" data-duration="{rnd(t1 - t)}" data-track-index="{10 if n % 2 else 13}" '
            f'data-media-start="{DROPS[c["drop"]]}" data-volume="{MUSIC_VOL}" data-fade-in="0.02" data-fade-out="1.4" '
            f'src="assets/audio/orbis-cut.flac"></audio>'
        )
        for k, tc in enumerate(clicks):
            audio.append(
                f'<audio id="sfx-{sfx}" class="clip" data-start="{rnd(t + tc)}" data-duration="0.366" '
                f'data-track-index="{11 + k % 2}" data-volume="{CLICK_VOL}" data-audio-group="sfx" src="assets/audio/click-soft.mp3"></audio>'
            )
            sfx += 1
        slots.append(dict(id=c["id"], composition=cid, title=c["title"], stage=c["stage"], start=t, end=t1, duration=rnd(t1 - t), frames=nf))
        f0 += nf
    total = at(f0)
    index = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width={W}, height={H}" />
    <title>Replica × Agents and Humans: vertical clips</title>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: {W}px; height: {H}px; overflow: hidden; background: #f4f4f2; }}
      #root {{ position: relative; width: {W}px; height: {H}px; overflow: hidden; }}
    </style>
  </head>
  <body>
    <!-- Twenty vertical clips back to back. Render one with its slot from slots.json (start/end). Generated by tools/build.py. -->
    <div id="root" data-composition-id="main" data-start="0" data-duration="{total}" data-width="{W}" data-height="{H}">
      {(chr(10) + "      ").join(mounts)}
      {(chr(10) + "      ").join(audio)}
    </div>
    <script>
      window.__timelines = window.__timelines || {{}};
      const tl = gsap.timeline({{ paused: true }});
      tl.set({{}}, {{}}, {total});
      window.__timelines["main"] = tl;
    </script>
  </body>
</html>
"""
    with open(os.path.join(ROOT, "index.html"), "w") as f:
        f.write(index)
    with open(os.path.join(ROOT, "slots.json"), "w") as f:
        json.dump(dict(fps=FPS, total=total, clips=slots), f, indent=2)
    print(f"{len(CLIPS)} clips, {total} s, {sfx} clicks")


if __name__ == "__main__":
    main()
