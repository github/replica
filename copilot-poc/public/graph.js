// Memory graph: an Obsidian-style view of team memories. Plain SVG and a small force layout, no library.
// Nodes are memories plus what they connect to (people, sources, topics), so memories that share a topic or an
// owner sit near each other. Drag a node, hover to light up its neighbours, click or press Enter for details.
;(function () {
  const NS = "http://www.w3.org/2000/svg"
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches
  const svg = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n }
  const KIND = {
    memory: { r: 7, label: "Memory" },
    person: { r: 5, label: "Person" },
    source: { r: 4, label: "Source" },
    topic: { r: 5, label: "Topic" },
  }
  const short = (text, words = 4) => { const w = text.replace(/[.;:,]/g, "").split(/\s+/); return w.slice(0, words).join(" ") + (w.length > words ? "…" : "") }

  function build(memories) {
    const nodes = new Map()
    const links = []
    const node = (id, kind, label, data) => { if (!nodes.has(id)) nodes.set(id, { id, kind, label, data, x: 0, y: 0, vx: 0, vy: 0, degree: 0 }); return nodes.get(id) }
    memories.forEach((m, i) => {
      const mem = node(`m${i}`, "memory", short(m.text), m)
      const ends = [node(`p:${m.owner}`, "person", m.owner), node(`s:${m.source}`, "source", m.source), ...(m.topics ?? []).map((t) => node(`t:${t}`, "topic", t))]
      for (const end of ends) { links.push({ a: mem, b: end }); mem.degree++; end.degree++ }
    })
    return { nodes: [...nodes.values()], links }
  }

  function layout({ nodes, links }, w, h, steps) {
    nodes.forEach((n, i) => { const a = (i / nodes.length) * Math.PI * 2; n.x = w / 2 + Math.cos(a) * w * 0.3; n.y = h / 2 + Math.sin(a) * h * 0.3 })
    let alpha = 1
    const tick = () => {
      for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j]
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy || 0.01
        const f = ((w * h) / 120 * alpha) / d2, d = Math.sqrt(d2)
        dx /= d; dy /= d
        a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f
      }
      for (const { a, b } of links) {
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1
        const f = (d - Math.max(48, Math.min(w, h) / 5)) * 0.04 * alpha
        a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f
      }
      for (const n of nodes) {
        if (n.fixed) { n.vx = n.vy = 0; continue }
        n.vx += (w / 2 - n.x) * 0.006 * alpha; n.vy += (h / 2 - n.y) * 0.006 * alpha
        n.vx *= 0.6; n.vy *= 0.6
        n.x = Math.max(14, Math.min(w - 14, n.x + n.vx)); n.y = Math.max(14, Math.min(h - 18, n.y + n.vy))
      }
      alpha *= 0.985
    }
    for (let i = 0; i < steps; i++) tick()
    return { tick, warm: () => { alpha = Math.max(alpha, 0.35) }, alpha: () => alpha }
  }

  window.memoryGraph = function memoryGraph(memories, { onSelect, width = 400, height = 300 } = {}) {
    const wrap = document.createElement("div")
    wrap.className = "mgraph"
    const W = width, H = height
    const graph = build(memories)
    const sim = layout(graph, W, H, reduced() ? 300 : 40)
    const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": `Memory graph: ${memories.length} memories and what links them` })
    const edgeLayer = svg("g", { class: "edges" })
    const nodeLayer = svg("g", { class: "nodes" })
    // Zoom and pan move this group; the simulation keeps working in graph coordinates.
    const view = svg("g", { class: "view" })
    view.append(edgeLayer, nodeLayer)
    root.append(view)
    let k = 1, tx = 0, ty = 0
    const applyView = () => view.setAttribute("transform", `translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${k.toFixed(3)})`)
    const toSvg = (cx, cy) => { const box = root.getBoundingClientRect(); return [(cx - box.left) * (W / box.width), (cy - box.top) * (H / box.height)] }
    const toGraph = (cx, cy) => { const [px, py] = toSvg(cx, cy); return [(px - tx) / k, (py - ty) / k] }
    function zoomAt(px, py, factor) {
      const next = Math.max(0.4, Math.min(4, k * factor))
      tx = px - (px - tx) * (next / k); ty = py - (py - ty) * (next / k); k = next
      applyView(); zoomLabel.textContent = `${Math.round(k * 100)}%`
    }
    const edges = graph.links.map((l) => { const line = svg("line"); edgeLayer.append(line); return { ...l, line } })
    const neighbours = new Map(graph.nodes.map((n) => [n, new Set([n])]))
    for (const { a, b } of graph.links) { neighbours.get(a).add(b); neighbours.get(b).add(a) }

    const views = graph.nodes.map((n) => {
      const g = svg("g", { class: `node ${n.kind}${n.data?.gone ? " gone" : ""}`, tabindex: "0", role: "button", "aria-label": `${KIND[n.kind].label}: ${n.data?.text ?? n.label}` })
      const r = KIND[n.kind].r + Math.min(4, n.degree - 1)
      g.append(svg("circle", { r: r + 6, class: "hit" }), svg("circle", { r, class: "dot" }))
      const text = svg("text", { y: r + 12, "text-anchor": "middle" })
      text.textContent = n.label
      g.append(text)
      nodeLayer.append(g)
      const focus = (on) => {
        wrap.classList.toggle("focusing", on)
        const near = neighbours.get(n)
        views.forEach((v) => v.g.classList.toggle("near", on && near.has(v.n)))
        edges.forEach((e) => e.line.classList.toggle("near", on && (e.a === n || e.b === n)))
      }
      g.addEventListener("pointerenter", () => focus(true))
      g.addEventListener("pointerleave", () => focus(false))
      g.addEventListener("focus", () => focus(true))
      g.addEventListener("blur", () => focus(false))
      const select = () => { views.forEach((v) => v.g.classList.toggle("selected", v.n === n)); onSelect?.(n) }
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select() } })
      // Drag: pin the node under the pointer; a press without movement selects it.
      g.addEventListener("pointerdown", (e) => {
        e.preventDefault(); g.setPointerCapture(e.pointerId)
        e.stopPropagation()
        let moved = false
        const move = (ev) => { moved = true; n.fixed = true; [n.x, n.y] = toGraph(ev.clientX, ev.clientY); sim.warm(); kick() }
        const up = () => { g.removeEventListener("pointermove", move); g.removeEventListener("pointerup", up); n.fixed = false; if (!moved) select() }
        g.addEventListener("pointermove", move); g.addEventListener("pointerup", up)
      })
      return { n, g }
    })

    const paint = () => {
      for (const e of edges) { e.line.setAttribute("x1", e.a.x); e.line.setAttribute("y1", e.a.y); e.line.setAttribute("x2", e.b.x); e.line.setAttribute("y2", e.b.y) }
      for (const v of views) v.g.setAttribute("transform", `translate(${v.n.x.toFixed(1)} ${v.n.y.toFixed(1)})`)
    }
    let running = false
    const kick = () => {
      if (reduced()) { sim.tick(); paint(); return }
      if (running) return
      running = true
      const frame = () => { sim.tick(); paint(); if (sim.alpha() > 0.02 && wrap.isConnected) requestAnimationFrame(frame); else running = false }
      requestAnimationFrame(frame)
    }
    paint()
    const legend = document.createElement("div")
    legend.className = "mlegend"
    for (const kind of Object.keys(KIND)) { const s = document.createElement("span"); s.className = kind; s.textContent = KIND[kind].label; legend.append(s) }
    // Controls: search, zoom out, zoom level, zoom in, fit.
    const btn = (label, text, run) => { const b = document.createElement("button"); b.type = "button"; b.className = "gbtn"; b.setAttribute("aria-label", label); b.title = label; b.textContent = text; b.addEventListener("click", run); return b }
    const zoomLabel = document.createElement("span")
    zoomLabel.className = "gzoom"; zoomLabel.textContent = "100%"; zoomLabel.setAttribute("aria-live", "polite")
    const search = document.createElement("input")
    search.type = "search"; search.className = "gsearch"; search.placeholder = "Search memories, people, topics"; search.setAttribute("aria-label", "Search the memory graph")
    const found = document.createElement("span")
    found.className = "gfound"; found.setAttribute("aria-live", "polite")
    const matches = () => { const q = search.value.trim().toLowerCase(); return q ? views.filter((v) => `${v.n.label} ${v.n.data?.text ?? ""}`.toLowerCase().includes(q)) : [] }
    function centerOn(n) { tx = W / 2 - n.x * k; ty = H / 2 - n.y * k; applyView() }
    search.addEventListener("input", () => {
      const hit = matches(), q = search.value.trim()
      wrap.classList.toggle("searching", Boolean(q))
      views.forEach((v) => v.g.classList.toggle("match", hit.includes(v)))
      edges.forEach((e) => e.line.classList.toggle("match", hit.some((v) => v.n === e.a || v.n === e.b)))
      found.textContent = q ? `${hit.length} ${hit.length === 1 ? "match" : "matches"}` : ""
    })
    search.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return
      e.preventDefault()
      const first = matches()[0]
      if (!first) return
      if (k < 1.4) { const f = 1.6 / k; zoomAt(W / 2, H / 2, f) }
      centerOn(first.n); views.forEach((v) => v.g.classList.toggle("selected", v === first)); onSelect?.(first.n)
    })
    const fit = () => { k = 1; tx = 0; ty = 0; applyView(); zoomLabel.textContent = "100%" }
    const controls = document.createElement("div")
    controls.className = "gcontrols"
    const zoomGroup = document.createElement("div")
    zoomGroup.className = "gzoomgroup"; zoomGroup.setAttribute("role", "group"); zoomGroup.setAttribute("aria-label", "Zoom")
    zoomGroup.append(btn("Zoom out", "−", () => zoomAt(W / 2, H / 2, 1 / 1.25)), zoomLabel, btn("Zoom in", "+", () => zoomAt(W / 2, H / 2, 1.25)), btn("Fit to view", "Fit", fit))
    controls.append(search, found, zoomGroup)
    // Wheel or pinch zooms around the pointer; dragging the background pans; + − 0 from the keyboard.
    root.addEventListener("wheel", (e) => { e.preventDefault(); const [px, py] = toSvg(e.clientX, e.clientY); zoomAt(px, py, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))) }, { passive: false })
    root.addEventListener("pointerdown", (e) => {
      if (e.target.closest?.(".node")) return
      root.setPointerCapture(e.pointerId)
      const box = root.getBoundingClientRect(), sx = W / box.width, sy = H / box.height
      let lx = e.clientX, ly = e.clientY
      wrap.classList.add("panning")
      const move = (ev) => { tx += (ev.clientX - lx) * sx; ty += (ev.clientY - ly) * sy; lx = ev.clientX; ly = ev.clientY; applyView() }
      const up = () => { root.removeEventListener("pointermove", move); root.removeEventListener("pointerup", up); wrap.classList.remove("panning") }
      root.addEventListener("pointermove", move); root.addEventListener("pointerup", up)
    })
    wrap.addEventListener("keydown", (e) => {
      if (e.target === search) return
      if (e.key === "+" || e.key === "=") zoomAt(W / 2, H / 2, 1.25)
      else if (e.key === "-") zoomAt(W / 2, H / 2, 1 / 1.25)
      else if (e.key === "0") fit()
      else if (e.key === "/") { e.preventDefault(); search.focus() }
    })
    wrap.append(controls, root, legend)
    requestAnimationFrame(kick)
    return wrap
  }
})()
