// Accessible charts for Copilot's dashboard screens: donut, bar, stacked bar and line. The chart data is validated in
// the container and only ever lands in text nodes and attributes. Each chart has a title, a one-sentence takeaway,
// a Chart/Table switch with an equivalent table, a legend, and marks you can step through with the arrow keys.
// Flat colours only, no pattern fills: neighbouring series use contrasting Primer data hues, bars and slices are
// separated by a thin gap in the background colour, lines keep marker shapes, and every mark is named in words
// (labels, legend, tooltip and the table view), so colour is never the only cue.
// Accessibility patterns follow Carbon Charts (Apache-2.0) and the W3C WAI complex-images tutorial; no code is copied.
;(function () {
  const NS = "http://www.w3.org/2000/svg"
  const h = (tag, cls, ...kids) => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    for (const k of kids) if (k != null && k !== false) n.append(k)
    return n
  }
  const sv = (tag, attrs = {}, ...kids) => {
    const n = document.createElementNS(NS, tag)
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, String(v))
    n.append(...kids)
    return n
  }
  // Primer Primitives data-visualization hues, in an order that keeps neighbours distinct.
  const HUES = ["blue", "orange", "purple", "green", "pink"]
  const SHAPES = ["circle", "square", "triangle", "diamond", "circle"]
  const color = (i) => `var(--data-${HUES[i % HUES.length]}-color-emphasis)`
  let uid = 0

  const fmt = (v, unit) => {
    const n = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(v)
    if (!unit) return n
    return unit === "%" ? `${n}%` : /^[$€£¥]$/.test(unit) ? `${unit}${n}` : `${n} ${unit}`
  }
  const niceMax = (v) => {
    if (v <= 0) return 1
    const p = 10 ** Math.floor(Math.log10(v))
    return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((m) => m >= v)
  }

  const fill = (_id, i) => color(i)
  function marker(shape, x, y, r, i) {
    const common = { fill: color(i), stroke: "var(--bgColor-default)", "stroke-width": 1.5 }
    if (shape === "square")
      return sv("rect", { x: x - r, y: y - r, width: r * 2, height: r * 2, ...common })
    if (shape === "triangle")
      return sv("path", {
        d: `M${x} ${y - r * 1.2}L${x + r * 1.1} ${y + r}L${x - r * 1.1} ${y + r}Z`,
        ...common,
      })
    if (shape === "diamond")
      return sv("path", {
        d: `M${x} ${y - r * 1.3}L${x + r * 1.3} ${y}L${x} ${y + r * 1.3}L${x - r * 1.3} ${y}Z`,
        ...common,
      })
    return sv("circle", { cx: x, cy: y, r, ...common })
  }
  function swatch(chart, i, id) {
    const s = sv("svg", { viewBox: "0 0 12 12", class: "ch-sw", "aria-hidden": "true" })
    if (chart.type === "line")
      s.append(
        sv("line", { x1: 0, x2: 12, y1: 6, y2: 6, stroke: color(i), "stroke-width": 2 }),
        marker(SHAPES[i], 6, 6, 3, i),
      )
    else s.append(sv("rect", { width: 12, height: 12, rx: 2, fill: color(i) }))
    return s
  }

  // Axes for bar, stacked and line: gridlines with value ticks, category labels underneath.
  const W = 360,
    H = 200,
    L = 40,
    R = 8,
    T = 10,
    B = 26
  function axes(svg, chart, max) {
    const g = sv("g", { class: "ch-axis", "aria-hidden": "true" })
    for (let t = 0; t <= 4; t++) {
      const y = T + (H - T - B) * (1 - t / 4)
      g.append(
        sv("line", { x1: L, x2: W - R, y1: y, y2: y, class: t ? "ch-grid" : "ch-base" }),
        sv(
          "text",
          { x: L - 6, y: y + 3.5, "text-anchor": "end" },
          fmt((max * t) / 4, chart.unit === "%" ? "%" : ""),
        ),
      )
    }
    const step = (W - L - R) / chart.labels.length
    const every = Math.ceil(chart.labels.length / 7)
    chart.labels.forEach((lab, i) => {
      if (i % every) return
      const x =
        chart.type === "line"
          ? L + ((W - L - R) * i) / Math.max(1, chart.labels.length - 1)
          : L + step * (i + 0.5)
      g.append(
        sv(
          "text",
          { x, y: H - 8, "text-anchor": "middle" },
          lab.length > 10 ? `${lab.slice(0, 9)}…` : lab,
        ),
      )
    })
    svg.append(g)
  }
  const y = (v, max) => T + (H - T - B) * (1 - v / max)

  function drawCartesian(svg, chart, id, marks) {
    const n = chart.labels.length
    const totals = chart.labels.map((_, c) =>
      chart.type === "stacked"
        ? chart.series.reduce((s, se) => s + (se.values[c] || 0), 0)
        : Math.max(...chart.series.map((se) => se.values[c] || 0)),
    )
    const max = niceMax(Math.max(...totals, 0))
    axes(svg, chart, max)
    const step = (W - L - R) / n
    if (chart.type === "line") {
      const x = (c) => L + ((W - L - R) * c) / Math.max(1, n - 1)
      chart.series.forEach((se, i) => {
        const pts = se.values.map((v, c) => [x(c), y(v, max)])
        const d = pts
          .map(([px, py], c) => `${c ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`)
          .join("")
        if (chart.series.length === 1)
          svg.append(
            sv("path", {
              d: `${d}L${x(n - 1)} ${y(0, max)}L${L} ${y(0, max)}Z`,
              fill: color(i),
              opacity: 0.14,
              "aria-hidden": "true",
            }),
          )
        svg.append(
          sv("path", {
            d,
            fill: "none",
            stroke: color(i),
            "stroke-width": 2,
            "stroke-dasharray": i ? "5 3" : null,
            "aria-hidden": "true",
          }),
        )
        pts.forEach(([px, py], c) =>
          marks.push({
            el: svg.appendChild(marker(SHAPES[i], px, py, 3.5, i)),
            label: `${se.name}, ${chart.labels[c]}: ${fmt(se.values[c], chart.unit)}`,
          }),
        )
      })
      return
    }
    const groups = chart.type === "stacked" ? 1 : chart.series.length
    const bw = Math.min(28, (step * 0.7) / groups)
    chart.labels.forEach((lab, c) => {
      let base = 0
      chart.series.forEach((se, i) => {
        const v = se.values[c] || 0
        const x0 =
          chart.type === "stacked"
            ? L + step * (c + 0.5) - bw / 2
            : L + step * (c + 0.5) - (bw * groups) / 2 + bw * i
        const top = y(base + v, max),
          bottom = y(base, max)
        const rect = sv("rect", {
          x: x0,
          y: top,
          width: bw - (groups > 1 ? 2 : 0),
          height: Math.max(0, bottom - top),
          fill: fill(id, i),
          stroke: "var(--bgColor-default)",
          "stroke-width": chart.type === "stacked" ? 1 : 0,
        })
        svg.append(rect)
        marks.push({
          el: rect,
          label: `${chart.series.length > 1 ? `${se.name}, ` : ""}${lab}: ${fmt(v, chart.unit)}`,
        })
        if (chart.type === "stacked") base += v
      })
    })
  }

  function drawDonut(svg, chart, id, marks) {
    svg.setAttribute("viewBox", "0 0 200 200")
    const values = chart.series[0].values
    const total = values.reduce((s, v) => s + v, 0) || 1
    let a = -Math.PI / 2
    values.forEach((v, i) => {
      const b = a + (v / total) * Math.PI * 2
      const big = b - a > Math.PI ? 1 : 0
      const p = (r, t) => `${100 + r * Math.cos(t)} ${100 + r * Math.sin(t)}`
      const d = `M${p(80, a)}A80 80 0 ${big} 1 ${p(80, b)}L${p(50, b)}A50 50 0 ${big} 0 ${p(50, a)}Z`
      const seg = sv("path", {
        d,
        fill: fill(id, i),
        stroke: "var(--bgColor-default)",
        "stroke-width": 2,
      })
      svg.append(seg)
      marks.push({
        el: seg,
        label: `${chart.labels[i]}: ${fmt(v, chart.unit)} (${Math.round((v / total) * 100)}%)`,
      })
      a = b
    })
    // A unit like "M requests" puts its magnitude on the number ("30M") and the rest on the label below.
    const [, mag = "", rest = ""] =
      /^([kKMB](?=\s|$))?\s*(.*)$/.exec(String(chart.unit ?? "").trim()) ?? []
    // Totals of 10,000 and up read compactly ("2.2M") so they fit inside the ring.
    const short =
      total >= 10_000 && !mag
        ? new Intl.NumberFormat(undefined, {
            notation: "compact",
            maximumFractionDigits: 1,
          }).format(total)
        : null
    const num = short ?? fmt(total)
    const centre = (/^[$€£¥]$/.test(rest) ? rest + num : rest === "%" ? `${num}%` : num) + mag
    const caption = (rest && !/^[$€£¥%]$/.test(rest) ? `Total ${rest}` : "Total").slice(0, 22)
    svg.append(
      sv(
        "text",
        // The number alone in the hole (the unit goes on the line below), shrunk to fit long values.
        {
          x: 100,
          y: 98,
          "text-anchor": "middle",
          class: "ch-total",
          "aria-hidden": "true",
          ...(centre.length > 5
            ? { "font-size": String(Math.max(14, 26 - (centre.length - 5) * 3)) }
            : {}),
        },
        centre,
      ),
      sv(
        "text",
        {
          x: 100,
          y: 116,
          "text-anchor": "middle",
          class: "ch-totallabel",
          "aria-hidden": "true",
          ...(caption.length > 14 ? { "font-size": "9" } : {}),
        },
        caption,
      ),
    )
  }

  function table(chart, id) {
    const donut = chart.type === "donut"
    const t = h("table", "ch-table")
    t.id = `${id}-table`
    t.append(h("caption", "sr", `${chart.title}, as a table`))
    const head = h("tr", null, h("th", null, donut ? "Category" : "Label"))
    head.firstChild.setAttribute("scope", "col")
    for (const se of chart.series) {
      const th = h("th", "num", donut ? "Value" : se.name)
      th.setAttribute("scope", "col")
      head.append(th)
    }
    t.append(h("thead", null, head))
    const body = h("tbody")
    chart.labels.forEach((lab, c) => {
      const th = h("th", null, lab)
      th.setAttribute("scope", "row")
      body.append(
        h(
          "tr",
          null,
          th,
          ...chart.series.map((se) => h("td", "num", fmt(se.values[c] ?? 0, chart.unit))),
        ),
      )
    })
    t.append(body)
    return t
  }

  function render(chart) {
    const id = `ch${++uid}`
    const fig = h("figure", "chart")
    fig.setAttribute("aria-labelledby", `${id}-title`)
    const title = h("h2", "ch-title", chart.title)
    title.id = `${id}-title`
    const summary = h("p", "ch-summary", chart.summary)
    summary.id = `${id}-sum`

    const svg = sv("svg", {
      viewBox: `0 0 ${W} ${H}`,
      class: `ch-svg ch-${chart.type}`,
      role: "group",
      "aria-labelledby": `${id}-title ${id}-sum`,
      "aria-roledescription": `${chart.type === "stacked" ? "stacked bar" : chart.type} chart`,
    })
    const n = chart.type === "donut" ? chart.labels.length : chart.series.length

    const marks = []
    if (chart.type === "donut") drawDonut(svg, chart, id, marks)
    else drawCartesian(svg, chart, id, marks)

    // One tab stop for the chart; arrow keys move between marks; a tooltip follows focus and hover.
    const tip = h("div", "ch-tip")
    tip.hidden = true
    tip.setAttribute("aria-hidden", "true")
    const plot = h("div", "ch-plot", svg, tip)
    const show = (m) => {
      const r = m.el.getBoundingClientRect(),
        p = plot.getBoundingClientRect()
      tip.textContent = m.label
      tip.hidden = false
      tip.style.left = `${Math.min(Math.max(r.left + r.width / 2 - p.left, 60), p.width - 60)}px`
      tip.style.top = `${r.top - p.top}px`
    }
    marks.forEach((m, i) => {
      m.el.setAttribute("tabindex", i ? "-1" : "0")
      m.el.setAttribute("role", "img")
      m.el.setAttribute("aria-label", m.label)
      m.el.classList.add("ch-mark")
      m.el.addEventListener("focus", () => show(m))
      m.el.addEventListener("blur", () => (tip.hidden = true))
      m.el.addEventListener("pointerenter", () => show(m))
      m.el.addEventListener("pointerleave", () => (tip.hidden = true))
      m.el.addEventListener("keydown", (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
        const to =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? marks.length - 1
              : step
                ? (i + step + marks.length) % marks.length
                : -1
        if (to < 0) return
        e.preventDefault()
        m.el.setAttribute("tabindex", "-1")
        marks[to].el.setAttribute("tabindex", "0")
        marks[to].el.focus()
      })
    })

    const legend = h("ul", "ch-legend")
    legend.setAttribute("aria-label", "Legend")
    const names = chart.type === "donut" ? chart.labels : chart.series.map((s) => s.name)
    if (names.length > 1)
      names.forEach((name, i) => legend.append(h("li", null, swatch(chart, i, id), name)))

    const tbl = table(chart, id)
    tbl.hidden = true
    const views = h("div", "ch-views")
    views.setAttribute("role", "group")
    views.setAttribute("aria-label", `${chart.title} view`)
    const btn = (label, isTable) => {
      const b = h("button", "ch-view", label)
      b.type = "button"
      b.setAttribute("aria-pressed", String(!isTable))
      b.addEventListener("click", () => {
        tbl.hidden = !isTable
        plot.hidden = isTable
        legend.hidden = isTable || names.length < 2
        views
          .querySelectorAll("button")
          .forEach((x) => x.setAttribute("aria-pressed", String(x === b)))
      })
      return b
    }
    views.append(btn("Chart", false), btn("Table", true))
    legend.hidden = names.length < 2

    fig.append(h("div", "ch-head", title, views), summary, plot, legend, tbl)
    return fig
  }

  window.replicaCharts = { render }
})()
