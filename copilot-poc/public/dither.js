// Replica's AsciiGradient (hub/client/pages/home-index-page/ascii-gradient, MIT), ported to plain JS and recoloured
// in a cycle of palettes. The field is an 8×8 Bayer dither of square cells: empty on the left, dense on the right, with a
// gently waving edge, a slow "bulge" that roams (and leans toward the mouse), and palettes that wipe from one to
// the next every 15 s. Drawn on a canvas at one pixel per cell and scaled up with crisp edges.
// Off under reduced motion (a still frame is drawn) and while the tab is hidden or the field is off screen.
;(() => {
  const DENSITY_WIDTH = 0.44, COLOR_MIX_DELAY = 0.025, COLOR_MIX_WIDTH = 0.075
  const HOLD = 12, TRANSITION = 3, WIPE = 0.08
  // Rainbow palettes, each a base pixel colour and a lighter highlight (Replica: #258B48 / #47B966).
  const PALETTES = [
    ["#d1344c", "#ff7a8a"], ["#e0701f", "#ffa95c"], ["#c9a400", "#f5d54a"], ["#258b48", "#47b966"],
    ["#0f8fa8", "#3fd0e6"], ["#2f6fe0", "#76a5ff"], ["#7a4fe0", "#b394ff"], ["#c03fa8", "#f07fdc"],
  ].map(([p, h]) => [hex(p), hex(h)])
  function hex(c) { const n = parseInt(c.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255] }
  // 85% of the way to white: light enough that the field reads against it, still clearly that palette.
  // The tint leans toward the page: near-white in light mode, near the dark canvas (#0d1117) in dark mode.
  const darkScheme = () => document.documentElement.dataset.colorMode === "dark" || (document.documentElement.dataset.colorMode !== "light" && matchMedia("(prefers-color-scheme: dark)").matches)
  const tint = ([r, g, b]) => { const to = darkScheme() ? [13, 17, 23] : [255, 255, 255], k = darkScheme() ? 0.8 : 0.85; return [r, g, b].map((c, i) => Math.round(c + (to[i] - c) * k)) }
  const smooth = (t) => t * t * (3 - 2 * t)
  const clamp = (t) => Math.max(0, Math.min(1, t))

  function fieldState(h, v, phase) {
    const edge = 0.4 + Math.sin(phase * 0.35) * 0.025 - v * 0.03 + Math.sin(v * Math.PI * 2 + 0.4 + phase * 0.22) * 0.04 + Math.sin(v * Math.PI * 5 + 0.7 - phase * 0.31) * 0.02
    return { density: smooth(clamp((h - edge) / DENSITY_WIDTH)), edge }
  }
  const highlightChance = (h, edge) => smooth(clamp((h - (edge + DENSITY_WIDTH + COLOR_MIX_DELAY)) / COLOR_MIX_WIDTH))
  function paletteState(phase) {
    const seg = HOLD + TRANSITION, i = Math.floor(phase / seg) % PALETTES.length
    return { current: i, next: (i + 1) % PALETTES.length, transition: smooth(clamp((phase % seg - HOLD) / TRANSITION)) }
  }
  function paletteChance(h, v, t) {
    if (t <= 0) return 0
    if (t >= 1) return 1
    const curve = (v - 0.5) * 0.035 + Math.sin(v * Math.PI * 2 + 0.5) * 0.035
    return smooth(clamp((h - (1.08 - t * 1.16 + curve)) / WIPE))
  }
  // The exact 8×8 Bayer rank, offset per channel like Replica's.
  function bayer(cx, cy) {
    let r = 0
    for (let bit = 0; bit < 3; bit++) { const c = (cx >> bit) & 1, w = (cy >> bit) & 1; r = r * 4 + 2 * (c ^ w) + c }
    return (r + 0.5) / 64
  }

  // start: where the host's left edge sits in the field (0 = the whole field, 0.3 = just the dense right side).
  const PRESETS = {
    edge: { start: 0.3, background: null },          // the strip down the right of each page
    poster: { start: 0, background: "tint" },        // the video card, on a light tint of the palette showing
    signin: { start: 0.08, background: null },       // the sign-in page: across the right, straight onto the page like Replica Hub
  }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  const hover = matchMedia("(hover: hover) and (pointer: fine)")

  window.ditherBand = function ditherBand(host, preset = "edge") {
    const opts = PRESETS[preset] ?? PRESETS.edge
    const canvas = document.createElement("canvas")
    canvas.className = "dithercanvas"
    canvas.setAttribute("aria-hidden", "true")
    host.replaceChildren(canvas)
    const ctx = canvas.getContext("2d")
    let cells = null, cols = 0, rows = 0, img = null
    let phase = Math.random() * PALETTES.length * (HOLD + TRANSITION)
    let bx = 0.56, by = 0.5, strength = 0, influence = 0, px = 0.56, py = 0.5, target = 0
    let frame = 0, last = null, lastDraw = 0, visible = false

    function layout() {
      const w = canvas.clientWidth, h = canvas.clientHeight
      if (!w || !h) return false
      const c = Math.ceil(w / 8), r = Math.ceil(h / 8)
      if (c === cols && r === rows && cells) return true
      cols = c; rows = r; canvas.width = cols; canvas.height = rows
      img = ctx.createImageData(cols, rows)
      cells = []
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        cells.push({ h: opts.start + (x / cols) * (1 - opts.start), v: y / rows, t: bayer(x, y), ct: bayer(x + 3, y + 5), pt: bayer(x + 6, y + 1) })
      }
      return true
    }
    function draw() {
      if (!layout()) return
      const pal = paletteState(phase), cur = PALETTES[pal.current], nxt = PALETTES[pal.next]
      const radius = (520 + Math.sin((phase * Math.PI * 2) / 18) * 42)
      const data = img.data
      const curTint = tint(cur[0]), nxtTint = tint(nxt[0])
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i], s = fieldState(cell.h, cell.v, phase)
        let density = s.density
        const dx = (cell.h - bx) * 1536, dy = (cell.v - by) * 1024
        const dist = (dx * dx + dy * dy) / (radius * radius)
        const leftFade = clamp((cell.h - 0.5) / 0.078)
        if (dist < 1 && leftFade > 0 && strength > 0) {
          const falloff = (1 - dist) ** 3 * leftFade, bend = Math.sin(dx / 140 + dy / 200 + phase / 4) * 0.16
          density += strength * falloff * ((0.5 - density) * 0.85 + bend)
        }
        const o = i * 4
        if (density <= cell.t) {
          if (opts.background) { const g = paletteChance(cell.h, cell.v, pal.transition) > cell.pt ? nxtTint : curTint; data[o] = g[0]; data[o + 1] = g[1]; data[o + 2] = g[2]; data[o + 3] = 255 }
          else data[o + 3] = 0
          continue
        }
        const pal2 = paletteChance(cell.h, cell.v, pal.transition) > cell.pt ? nxt : cur
        const [r, g, b] = pal2[highlightChance(cell.h, s.edge) > cell.ct ? 1 : 0]
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255
      }
      ctx.putImageData(img, 0, 0)
    }
    function tick(time) {
      frame = requestAnimationFrame(tick)
      const dt = last === null ? 1 / 60 : Math.min(0.1, (time - last) / 1000)
      last = time; phase += dt
      influence += (target - influence) * Math.min(1, dt * 6)
      const roamX = 0.56 + Math.sin((phase * Math.PI * 2) / 24) * 0.156, roamY = 0.5 + Math.sin((phase * Math.PI * 2) / 31 + 0.65) * 0.215
      const k = Math.min(1, dt * 4)
      bx += (roamX + (px - roamX) * influence * 0.55 - bx) * k
      by += (roamY + (py - roamY) * influence * 0.55 - by) * k
      strength += (0.78 + Math.sin((phase * Math.PI * 2) / 20) * 0.1 + influence * 0.12 - strength) * k
      if (time - lastDraw >= 1000 / 30) { lastDraw = time; draw() } // 30 fps, like Replica
    }
    function run() {
      cancelAnimationFrame(frame); frame = 0; last = null
      if (visible && !reduced.matches && !document.hidden) frame = requestAnimationFrame(tick)
      else { if (reduced.matches) strength = 0; draw() }
    }
    function follow(e) {
      if (!hover.matches || e.pointerType !== "mouse") return
      const r = canvas.getBoundingClientRect()
      if (!r.width) return
      px = opts.start + clamp((e.clientX - r.left) / r.width) * (1 - opts.start)
      py = clamp((e.clientY - r.top) / r.height)
      target = e.clientX >= r.left - 120 ? 1 : 0 // lean toward the mouse once it's near the field
    }
    const sized = new ResizeObserver(() => { cells = null; draw() })
    const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting; run() })
    sized.observe(canvas); seen.observe(canvas)
    document.addEventListener("visibilitychange", run)
    reduced.addEventListener("change", run)
    window.addEventListener("pointermove", follow, { passive: true })
    draw()
    return () => {
      cancelAnimationFrame(frame); sized.disconnect(); seen.disconnect()
      document.removeEventListener("visibilitychange", run); reduced.removeEventListener("change", run)
      window.removeEventListener("pointermove", follow)
    }
  }
})()
