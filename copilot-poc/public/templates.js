// The templates that ship with the standard version. Each is a low-fidelity layout: grey blocks on a CSS grid,
// named after the Primer React component that fills them. The same definition draws the small card thumbnail and
// the full-size starter in the preview, so nobody starts from a blank canvas, and Copilot is told the layout too.
;(function () {
  const TEMPLATES = globalThis.REPLICA_TEMPLATE_DATA || []

  const h = (tag, cls, ...kids) => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    n.append(...kids.filter((k) => k != null))
    return n
  }
  // A grey bar standing in for a line of text; width as a percentage.
  const line = (w, cls = "") => {
    const s = h("i", `wf-l ${cls}`)
    s.style.width = `${w}%`
    return s
  }
  const lines = (...ws) => ws.map((w) => line(w))
  const repeat = (n, make) => Array.from({ length: n }, (_, i) => make(i))

  const NS = "http://www.w3.org/2000/svg"
  const sv = (tag, attrs) => {
    const n = document.createElementNS(NS, tag)
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v))
    return n
  }
  const legend = (n) =>
    h(
      "div",
      "wf-legend",
      ...repeat(n, (i) =>
        h("span", "wf-key", h("i", `wf-sw wf-s${i + 1}`), line([46, 52, 40][i % 3])),
      ),
    )
  function chartSvg(type) {
    const svg = sv("svg", { class: `wf-svg wf-svg-${type}`, "aria-hidden": "true" })
    if (type === "donut") {
      // Three arcs on one ring: 22%, 48%, 30% of the circle.
      svg.setAttribute("viewBox", "0 0 100 100")
      const C = 2 * Math.PI * 38
      let at = 0
      for (const [share, cls] of [
        [0.22, "wf-s1"],
        [0.48, "wf-s2"],
        [0.3, "wf-s3"],
      ]) {
        svg.append(
          sv("circle", {
            cx: 50,
            cy: 50,
            r: 38,
            fill: "none",
            class: cls,
            "stroke-width": 13,
            "stroke-dasharray": `${share * C} ${C}`,
            "stroke-dashoffset": -at * C,
            transform: "rotate(-90 50 50)",
          }),
        )
        at += share
      }
    } else if (type === "stackbar") {
      svg.setAttribute("viewBox", "0 0 120 80")
      svg.setAttribute("preserveAspectRatio", "none")
      for (const y of [10, 30, 50, 70])
        svg.append(sv("line", { x1: 0, x2: 120, y1: y, y2: y, class: "wf-grid" }))
      const stacks = [
        [10, 5, 8],
        [19, 10, 16],
        [22, 12, 18],
        [7, 3, 5],
      ]
      stacks.forEach((parts, i) => {
        let top = 70
        parts.forEach((v, j) => {
          top -= v
          svg.append(
            sv("rect", { x: 10 + i * 28, y: top, width: 16, height: v, class: `wf-s${j + 1}` }),
          )
        })
      })
    } else {
      // A rising line with points, the area under it, and a target line across.
      svg.setAttribute("viewBox", "0 0 120 80")
      svg.setAttribute("preserveAspectRatio", "none")
      for (const y of [12, 30, 48, 66])
        svg.append(sv("line", { x1: 0, x2: 120, y1: y, y2: y, class: "wf-grid" }))
      const ys = [70, 62, 62, 54, 49, 43, 41, 40, 30, 27, 24, 22, 22, 15, 17, 10, 10]
      const pts = ys.map((y, i) => [(i * 120) / (ys.length - 1), y])
      const path = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y}`).join(" ")
      svg.append(
        sv("path", { d: `${path} L120 78 L0 78 Z`, class: "wf-fill" }),
        sv("line", { x1: 0, x2: 120, y1: 20, y2: 20, class: "wf-target" }),
        sv("path", { d: path, class: "wf-stroke", fill: "none" }),
      )
    }
    return svg
  }

  const KINDS = {
    head: () => [
      h(
        "div",
        "wf-row",
        line(28, "wf-xl"),
        h("i", "wf-grow"),
        h("i", "wf-btn"),
        h("i", "wf-btn wf-primary"),
      ),
    ],
    title: () => [line(46, "wf-xl"), line(70)],
    nav: () => repeat(6, (i) => line([70, 55, 62, 48, 58, 40][i], i === 0 ? "wf-on" : "")),
    tree: () =>
      repeat(7, (i) => {
        const l = line([60, 50, 45, 55, 40, 52, 46][i])
        if ([1, 2, 5].includes(i)) l.classList.add("wf-in")
        return l
      }),
    metrics: (n) => [
      h("div", "wf-tiles", ...repeat(n, () => h("div", "wf-card", line(50), line(36, "wf-xl")))),
    ],
    chart: () => [
      line(30),
      h(
        "div",
        "wf-bars",
        ...repeat(12, (i) => {
          const b = h("i")
          b.style.height = `${[40, 55, 48, 70, 62, 78, 66, 84, 72, 90, 80, 95][i]}%`
          return b
        }),
      ),
    ],
    // Chart primitives: a title, the shape, and a legend of dots with label bars. SVG so they scale with the block.
    donut: () => [line(30), chartSvg("donut"), legend(3)],
    stackbar: () => [line(30), chartSvg("stackbar"), legend(3)],
    area: () => [line(34), chartSvg("area"), legend(1)],
    table: (n) => [
      h("div", "wf-tr wf-th", ...lines(60, 40, 50, 30)),
      ...repeat(n, (i) => h("div", "wf-tr", ...lines([80, 70, 85, 75][i % 4], 45, 55, 35))),
    ],
    list: (n) =>
      repeat(n, (i) =>
        h(
          "div",
          "wf-li",
          h("i", "wf-dot"),
          h(
            "div",
            "wf-stack",
            line([75, 60, 82, 68, 72, 58, 66][i % 7]),
            line([40, 32, 46, 36, 30, 44, 38][i % 7], "wf-faint"),
          ),
        ),
      ),
    form: (n) => [
      ...repeat(n, (i) => h("div", "wf-field", line([22, 30, 26][i % 3]), h("i", "wf-input"))),
      h("i", "wf-btn wf-primary"),
    ],
    cards: (n) => [
      h(
        "div",
        "wf-tiles",
        ...repeat(n, (i) =>
          h(
            "div",
            `wf-card wf-tall${i === 1 ? " wf-pick" : ""}`,
            line(45, "wf-xl"),
            ...lines(80, 70, 60),
            h("i", "wf-grow"),
            h("i", "wf-btn"),
          ),
        ),
      ),
    ],
    text: () => [
      line(45, "wf-xl"),
      ...lines(96, 92, 88, 94, 60),
      h("i", "wf-gap"),
      ...lines(90, 94, 86, 40),
    ],
    toolbar: () => [
      h(
        "div",
        "wf-row",
        h("i", "wf-input wf-search"),
        h("i", "wf-pill"),
        h("i", "wf-pill"),
        h("i", "wf-pill"),
        h("i", "wf-grow"),
        h("i", "wf-btn"),
      ),
    ],
    segmented: () => [h("div", "wf-row wf-center", h("i", "wf-seg wf-on"), h("i", "wf-seg"))],
    steps: () => [
      h("div", "wf-progress", h("i")),
      h("div", "wf-row", ...repeat(4, (i) => h("i", `wf-dot${i < 2 ? " wf-on" : ""}`))),
    ],
    footer: () => [
      h(
        "div",
        "wf-row",
        line(30),
        h("i", "wf-grow"),
        h("i", "wf-btn"),
        h("i", "wf-btn wf-primary"),
      ),
    ],
    aside: () =>
      repeat(4, (i) =>
        h(
          "div",
          "wf-field",
          line([30, 26, 34, 24][i], "wf-faint"),
          h("div", "wf-row", h("i", "wf-pill"), i % 2 ? null : h("i", "wf-pill")),
        ),
      ),
    column: (n) => [
      h("div", "wf-row", line(50), h("i", "wf-grow"), h("i", "wf-count")),
      ...repeat(n, (i) =>
        h(
          "div",
          "wf-card",
          line([80, 70, 85][i % 3]),
          line(40, "wf-faint"),
          h("div", "wf-row", h("i", "wf-pill"), h("i", "wf-grow"), h("i", "wf-dot")),
        ),
      ),
    ],
    tabs: () => [
      h("div", "wf-row wf-tabs", h("i", "wf-tab wf-on"), h("i", "wf-tab"), h("i", "wf-tab")),
    ],
    timeline: (n) =>
      repeat(n, (i) =>
        h(
          "div",
          "wf-li wf-tl",
          h("i", "wf-dot"),
          h(
            "div",
            "wf-stack",
            line([55, 62, 48, 58][i % 4]),
            h("div", "wf-card", ...lines(90, 70)),
          ),
        ),
      ),
    hero: () => [
      h(
        "div",
        "wf-hero",
        line(60, "wf-xxl"),
        line(44, "wf-xxl"),
        line(52),
        h("div", "wf-row wf-center", h("i", "wf-btn wf-primary"), h("i", "wf-btn")),
      ),
    ],
  }

  // Draws a template as a grid of grey blocks. With captions, each block names its Primer component (full size).
  function wireframe(t, { captions = false } = {}) {
    const grid = h("div", `wf${captions ? " wf-captioned" : ""}`)
    grid.setAttribute("aria-hidden", captions ? "false" : "true")
    grid.style.gridTemplateColumns = t.cols
    grid.style.gridTemplateRows = t.rows
    grid.style.gridTemplateAreas = t.areas.map((r) => `"${r}"`).join(" ")
    const order = [
      ...new Set(
        t.areas
          .join(" ")
          .split(/\s+/)
          .filter((a) => a !== "."),
      ),
    ]
    for (const area of order) {
      const [kind, caption, count = 4] = t.blocks[area]
      const block = h(
        "section",
        `wf-b wf-${kind}`,
        ...(KINDS[kind] ? KINDS[kind](count) : []).filter(Boolean),
      )
      block.style.gridArea = area
      block.dataset.cap = caption
      if (captions) {
        block.prepend(h("span", "wf-cap", caption))
        block.setAttribute("aria-label", caption)
      }
      grid.append(block)
    }
    return grid
  }
  // One line for Copilot's brief: the template and the blocks it starts from, in reading order.
  function layoutLine(t) {
    const order = [
      ...new Set(
        t.areas
          .join(" ")
          .split(/\s+/)
          .filter((a) => a !== "."),
      ),
    ]
    return `${t.name}: ${order.map((a) => t.blocks[a][1]).join(", ")}`
  }

  // Auto-named Figma layers ("Group 17394", "Frame 427320736") are shown by what they are instead.
  const GENERIC_LAYER =
    /^(group|frame|rectangle|vector|ellipse|line|component|instance|section|union|subtract|mask|image|container|auto layout|row cell|cell)?[\s_-]*\d*$/i
  const KIND_LABELS = {
    head: "Header",
    nav: "Navigation",
    tree: "Navigation",
    donut: "Donut chart",
    stackbar: "Bar chart",
    area: "Line chart",
    chart: "Chart",
    table: "Table",
    list: "List",
    metrics: "Metrics",
    cards: "Cards",
    form: "Form",
    tabs: "Tabs",
    toolbar: "Toolbar",
    title: "Title",
    text: "Text",
    footer: "Footer",
  }
  function regionLabel(name, kind) {
    const n = String(name ?? "").trim()
    return n && !GENERIC_LAYER.test(n) ? n : KIND_LABELS[kind] || "Section"
  }
  // Stacked layers drawn as one region each (the same join the server applies when reading a frame):
  // a box a quarter or more inside a larger one is joined into it, so regions never pile up.
  const SPECIFIC = new Set([
    "head",
    "nav",
    "tree",
    "metrics",
    "chart",
    "donut",
    "stackbar",
    "area",
    "table",
    "list",
    "form",
    "toolbar",
    "segmented",
    "steps",
    "tabs",
    "timeline",
  ])
  function joinRegions(list) {
    const area = (b) => b.w * b.h
    const inside = (b, a) => {
      const w = Math.min(b.x + b.w, a.x + a.w) - Math.max(b.x, a.x)
      const h = Math.min(b.y + b.h, a.y + a.h) - Math.max(b.y, a.y)
      return w > 0 && h > 0 && (w * h) / Math.max(area(b), 0.01) >= 0.25
    }
    let boxes = [...list]
      .filter((b) => b.w >= 3 && b.h >= 3)
      .sort((a, b) => area(b) - area(a))
      .map((b) => ({ ...b }))
    for (let changed = true; changed;) {
      changed = false
      for (const a of boxes) {
        const kids = boxes.filter((b) => b !== a && area(b) < area(a) && inside(b, a))
        if (!kids.length) continue
        const specific = kids.filter((k) => SPECIFIC.has(k.kind))
        if (!SPECIFIC.has(a.kind) && specific.length > 1) boxes = boxes.filter((b) => b !== a)
        else {
          if (!SPECIFIC.has(a.kind) && specific.length === 1 && !a.content) {
            a.kind = specific[0].kind
            a.name = specific[0].name || a.name
          }
          boxes = boxes.filter((b) => !kids.includes(b))
        }
        changed = true
        break
      }
    }
    return boxes
  }
  window.replicaRegionLabel = regionLabel
  window.replicaJoinRegions = joinRegions

  // A frame imported from Figma, drawn with the same blocks at the positions its layers had (percentages of the frame).
  const COUNTS = { nav: 6, list: 4, cards: 3, table: 4, metrics: 3, text: 3, form: 3 }
  function outline(boxes, ratio, { captions = false } = {}) {
    const wrap = h("div", `wf wf-abs${captions ? " wf-captioned" : ""}`)
    wrap.setAttribute("aria-hidden", captions ? "false" : "true")
    if (ratio) wrap.style.setProperty("--wf-ratio", String(ratio))
    for (const b of joinRegions(boxes)) {
      const kind = KINDS[b.kind] ? b.kind : "text"
      const block = h(
        "section",
        `wf-b wf-${kind}`,
        ...KINDS[kind](COUNTS[kind] ?? 3).filter(Boolean),
      )
      Object.assign(block.style, {
        left: `${b.x}%`,
        top: `${b.y}%`,
        width: `${b.w}%`,
        height: `${b.h}%`,
      })
      const label = regionLabel(b.name, kind)
      block.dataset.cap = label
      if (captions) {
        block.prepend(h("span", "wf-cap", label))
        block.setAttribute("aria-label", label)
      }
      wrap.append(block)
    }
    return wrap
  }

  window.REPLICA_TEMPLATES = TEMPLATES
  window.replicaWireframe = wireframe
  window.replicaWireOutline = outline
  window.replicaLayoutLine = layoutLine
})()
