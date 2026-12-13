// Renders the prototype from the state in the URL hash: the starter template, or the first screen Copilot designed.
// Copilot's screen is data (validated in the container) and goes into text nodes only; icons are constant Octicons.
;(function () {
  const h = (tag, cls, ...kids) => {
    const n = document.createElement(tag)
    if (cls) n.className = cls
    for (const k of kids) if (k != null && k !== false) n.append(k)
    return n
  }
  const icon = (name, cls = "oct") => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    s.setAttribute("viewBox", "0 0 16 16")
    s.setAttribute("aria-hidden", "true")
    s.setAttribute("class", cls)
    s.innerHTML = (window.OCTICONS || {})[name] || (window.OCTICONS || {}).note || ""
    return s
  }
  // The state rides in the URL fragment. If an intermediary (a Markdown link renderer, a copy, a redirect)
  // decodes the link once, encodeURIComponent's %25 turns back into a bare % and decodeURIComponent throws
  // on it. The hash is then already-decoded JSON, so parse it as-is rather than silently showing the starter.
  let state = {}
  const raw = location.hash.slice(1)
  try {
    state = JSON.parse(decodeURIComponent(raw) || "{}")
  } catch {
    try {
      state = JSON.parse(raw)
    } catch {
      state = {}
    }
  }
  const page = document.getElementById("page")
  if (!state.built) {
    const t = state.template || {
      slug: "welcome",
      name: "Welcome to the prototype",
      blurb:
        "This is your team's starter. Tell Copilot what to change, and the preview updates here.",
    }
    document.getElementById("crumb").textContent = t.outline
      ? "templates/figma"
      : `templates/${t.slug}`
    const shape =
      (window.REPLICA_TEMPLATES || []).find((x) => x.slug === t.slug) ||
      (window.REPLICA_TEMPLATES || [])[0]
    page.append(
      h("h1", null, t.name),
      h(
        "p",
        "lede",
        `${t.blurb} A low-fidelity starter: tell Copilot what your product is, and Build it fills these blocks.`,
      ),
    )
    if (t.outline?.length && window.replicaWireOutline)
      page.append(
        h(
          "div",
          "art art-figma",
          window.replicaWireOutline(t.outline, t.ratio, { captions: true }),
        ),
      )
    else if (shape) page.append(h("div", "art", window.replicaWireframe(shape, { captions: true })))
    return
  }

  // A replica of a Figma frame: every region at the frame's own position and size, with Copilot's content in it.
  if (state.screen?.layout === "figma") {
    renderFigmaReplica(state.screen)
    return
  }
  function renderFigmaReplica(sc) {
    document.querySelector(".bar")?.remove()
    document.body.classList.add("app", "replica")
    const statusOf = (statuses, text) => statuses?.[text]
    const draw = {
      bar(c) {
        return h(
          "div",
          "fr-bar",
          c.title ? h("strong", "fr-apptitle", c.title) : null,
          c.items?.length ? h("nav", "fr-topnav", draw.items(c, "tabs")) : null,
          c.search
            ? h(
                "label",
                "search",
                icon("search"),
                h("span", "sr", "Search"),
                Object.assign(h("input"), { type: "search", placeholder: c.search }),
              )
            : null,
          h("span", "grow"),
          ...(c.actions || []).map((a, i, all) =>
            h("button", `btn${i === all.length - 1 ? " primary" : ""}`, a),
          ),
        )
      },
      items(c, kind) {
        const across = ["tabs", "segmented", "steps"].includes(kind)
        const list = h("ul", across ? "fr-tabs" : "fr-nav")
        ;(c.items || []).forEach((it, i) => {
          const b = h(
            "a",
            i === 0 ? "current" : null,
            h("span", null, it.label),
            it.count != null ? h("span", "count", String(it.count)) : null,
          )
          b.href = "#"
          if (i === 0) b.setAttribute("aria-current", "page")
          list.append(h("li", null, b))
        })
        return list
      },
      metrics(c) {
        return h(
          "dl",
          "summary fr-metrics",
          ...(c.items || []).map((m) =>
            h(
              "div",
              "fig",
              h("dt", null, m.label),
              h(
                "dd",
                null,
                m.value,
                m.change ? h("span", `delta ${m.trend || "flat"}`, m.change) : null,
              ),
            ),
          ),
        )
      },
      table(c) {
        const t = h("table", "fr-table")
        const hr = h("tr")
        for (const col of c.columns) {
          const th = h("th", ["number", "money"].includes(col.kind) ? "num" : null, col.label)
          th.setAttribute("scope", "col")
          hr.append(th)
        }
        t.append(h("thead", null, hr))
        const body = h("tbody")
        for (const row of c.rows)
          body.append(
            h(
              "tr",
              null,
              ...row.map((v, i) => {
                const kind = c.columns[i]?.kind
                if (kind === "status" && v)
                  return h(
                    "td",
                    null,
                    h("span", `label ${statusOf(c.statuses, v) || "secondary"}`, v),
                  )
                return h("td", ["number", "money"].includes(kind) ? "num" : null, v)
              }),
            ),
          )
        t.append(body)
        return h("div", "fr-tablewrap", c.title ? h("h2", "fr-h", c.title) : null, t)
      },
      form(c) {
        return h(
          "div",
          "fr-form",
          c.title ? h("h2", "fr-h", c.title) : null,
          ...(c.fields || []).map((f) => {
            const l = h("label", "fr-field", h("span", null, f.label))
            const i = h("input")
            i.value = f.value
            i.readOnly = true
            l.append(i)
            return l
          }),
          c.action ? h("button", "btn primary", c.action) : null,
        )
      },
      text(c) {
        return h(
          "div",
          "fr-text",
          c.title ? h("h2", "fr-h", c.title) : null,
          c.text ? h("p", null, c.text) : null,
        )
      },
    }
    const frame = h("div", "fr-frame")
    frame.style.aspectRatio = String(sc.ratio || 1.6)
    // Screens saved before stacked layers were joined still carry them; drop the covered ones when drawing.
    const regions = window.replicaJoinRegions
      ? window.replicaJoinRegions(sc.regions || [])
      : sc.regions || []
    const label = (r) =>
      window.replicaRegionLabel ? window.replicaRegionLabel(r.name, r.kind) : r.name || r.kind
    for (const r of regions) {
      const box = h("section", `fr-r fr-${r.kind}`)
      box.setAttribute("aria-label", label(r))
      Object.assign(box.style, {
        left: `${r.x}%`,
        top: `${r.y}%`,
        width: `${r.w}%`,
        height: `${r.h}%`,
      })
      if (r.w < 40) box.classList.add("fr-narrow")
      const c = r.content
      let inner = null
      if (!c) inner = h("p", "fr-empty", label(r))
      else if (["head", "toolbar"].includes(r.kind)) inner = draw.bar(c)
      else if (["nav", "tree", "tabs", "segmented", "steps"].includes(r.kind))
        inner = draw.items(c, r.kind)
      else if (r.kind === "metrics") inner = draw.metrics(c)
      else if (["chart", "donut", "stackbar", "area"].includes(r.kind))
        inner = window.replicaCharts ? window.replicaCharts.render(c) : null
      else if (["table", "list", "timeline", "cards"].includes(r.kind)) inner = draw.table(c)
      else if (r.kind === "form") inner = draw.form(c)
      else inner = draw.text(c)
      if (inner) box.append(inner)
      frame.append(box)
    }
    const main = h(
      "main",
      "fr-main",
      h("div", "fr-scroll", frame),
      h(
        "p",
        "foot",
        `Replica of a Figma frame · ${sc.app} · sample data · ${state.branch || "copilot/prototype"}`,
      ),
    )
    document.getElementById("page").replaceWith(main)
    // A region whose content still overflows can be scrolled from the keyboard.
    requestAnimationFrame(() =>
      frame.querySelectorAll(".fr-r").forEach((r) => {
        if (r.scrollHeight > r.clientHeight + 2 || r.scrollWidth > r.clientWidth + 2) r.tabIndex = 0
      }),
    )
  }

  // When Copilot couldn't design a screen, a neutral starter: a team's work list, not the plan's sentences.
  const screen = state.screen || {
    app: "Workbench",
    icon: "project",
    nav: [
      { label: "Work", icon: "checklist", count: 24 },
      { label: "Projects", icon: "project" },
      { label: "Team", icon: "people" },
      { label: "Settings", icon: "gear" },
    ],
    page: {
      title: "Work",
      description: "Everything your team is working on this sprint.",
      action: "New item",
      secondary: "Export",
    },
    banner: null,
    metrics: [],
    filters: [
      { label: "Open", count: 18 },
      { label: "In review", count: 4 },
      { label: "Done", count: 2 },
    ],
    table: {
      columns: [
        { label: "Item", kind: "text" },
        { label: "Owner", kind: "person" },
        { label: "Status", kind: "status" },
        { label: "Updated", kind: "date" },
      ],
      rows: [
        ["Draft the onboarding copy", "Priya Shah", "In review", "2h ago"],
        ["Connect billing sandbox", "Sam Ortiz", "Open", "Yesterday"],
        ["Audit empty states", "Alex Kim", "Open", "Dec 9"],
        ["Ship settings layout", "Jordan Lee", "Done", "Dec 8"],
        ["Review copy for errors", "Priya Shah", "Open", "Dec 6"],
      ],
      statuses: { Open: "accent", "In review": "attention", Done: "done" },
    },
    inspector: null,
  }

  document.querySelector(".bar").remove()
  document.body.classList.add("app")
  const initials = (name) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?"
  const hue = (name) => [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)
  function avatar(name) {
    const a = h("span", "avatar", initials(name))
    a.style.setProperty("--h", hue(name))
    a.setAttribute("aria-hidden", "true")
    return a
  }
  function label(text) {
    const variant = screen.table.statuses?.[text] || "secondary"
    return h("span", `label ${variant}`, text)
  }

  // App header
  const search = h("label", "search", icon("search"), h("span", "sr", "Search"))
  const input = h("input")
  input.type = "search"
  input.placeholder = `Search ${screen.app}`
  search.append(input, h("kbd", null, "/"))
  const header = h(
    "header",
    "appbar",
    h("span", "mark", icon(screen.icon, "oct big")),
    h("strong", "appname", screen.app),
    search,
    h("span", "grow"),
    h("button", "iconbtn", icon("bell")),
    avatar("You Me"),
  )
  header.querySelector(".iconbtn").setAttribute("aria-label", "Notifications")

  // Navigation (NavList)
  const nav = h("nav", "navlist")
  nav.setAttribute("aria-label", screen.app)
  screen.nav.forEach((item, i) => {
    const a = h(
      "a",
      "nav-item",
      icon(item.icon),
      h("span", "navlabel", item.label),
      item.count != null ? h("span", "counter", String(item.count)) : null,
    )
    a.href = "#"
    if (i === 0) a.setAttribute("aria-current", "page")
    nav.append(a)
  })

  // Page header
  const actions = h(
    "div",
    "actions",
    screen.page.secondary ? h("button", "btn", screen.page.secondary) : null,
    screen.page.action ? h("button", "btn primary", icon("plus"), screen.page.action) : null,
  )
  const head = h(
    "div",
    "pagehead",
    h(
      "div",
      null,
      h("h1", null, screen.page.title),
      screen.page.description ? h("p", "desc", screen.page.description) : null,
    ),
    actions,
  )

  const banner = screen.banner
    ? h(
        "div",
        `banner ${screen.banner.kind}`,
        icon(
          screen.banner.kind === "success"
            ? "check-circle"
            : screen.banner.kind === "warning"
              ? "alert"
              : "bell",
        ),
        h("p", null, screen.banner.text),
      )
    : null
  if (banner) banner.setAttribute("role", "status")

  // Summary strip: one quiet row, not a grid of cards
  const summary = screen.metrics.length
    ? h(
        "dl",
        "summary",
        ...screen.metrics.map((m) =>
          h(
            "div",
            "fig",
            h("dt", null, m.label),
            h(
              "dd",
              null,
              m.value,
              m.change
                ? h(
                    "span",
                    `delta ${m.trend || "flat"}`,
                    m.trend === "up"
                      ? icon("arrow-up")
                      : m.trend === "down"
                        ? icon("arrow-down")
                        : null,
                    m.change,
                  )
                : null,
            ),
          ),
        ),
      )
    : null

  // Saved views + filter
  const views = h("div", "seg")
  views.setAttribute("role", "tablist")
  views.setAttribute("aria-label", "Saved views")
  screen.filters.forEach((f, i) => {
    const b = h(
      "button",
      "segbtn",
      f.label,
      f.count != null ? h("span", "counter", String(f.count)) : null,
    )
    b.setAttribute("role", "tab")
    b.setAttribute("aria-selected", String(i === 0))
    b.addEventListener("click", () =>
      views
        .querySelectorAll("button")
        .forEach((x) => x.setAttribute("aria-selected", String(x === b))),
    )
    views.append(b)
  })
  const filter = h("label", "filter", icon("filter"), h("span", "sr", "Filter"))
  const finput = h("input")
  finput.type = "search"
  finput.placeholder = `Filter ${screen.page.title.toLowerCase()}`
  filter.append(finput)
  const filterbar = h(
    "div",
    "filterbar",
    screen.filters.length ? views : null,
    filter,
    h("button", "btn", icon("sort-desc"), "Sort"),
  )

  // Table (DataTable)
  const cols = screen.table.columns
  const end = (k) => k === "money" || k === "number"
  const table = h("table", "datatable")
  const thead = h(
    "thead",
    null,
    h(
      "tr",
      null,
      ...cols.map((c) => {
        const th = h("th", end(c.kind) ? "end" : null, c.label)
        th.scope = "col"
        return th
      }),
    ),
  )
  const tbody = h("tbody")
  function cell(value, col) {
    if (col.kind === "status") return h("td", null, label(value))
    if (col.kind === "person") return h("td", null, h("span", "person", avatar(value), value))
    return h("td", end(col.kind) ? "end num" : col.kind === "date" ? "muted" : "wrap", value)
  }
  let selected = 0
  screen.table.rows.forEach((row, r) => {
    const tr = h("tr", null, ...row.map((v, i) => cell(v, cols[i])))
    tr.tabIndex = 0
    tr.addEventListener("click", () => select(r))
    tr.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        select(r)
      }
    })
    tbody.append(tr)
  })
  table.append(thead, tbody)
  const tablewrap = h("div", "tablewrap", table)

  // Inspector: details of the selected row
  const inspector = h("aside", "inspector")
  inspector.setAttribute("aria-label", "Details")
  function select(r) {
    selected = r
    tbody
      .querySelectorAll("tr")
      .forEach((tr, i) => tr.setAttribute("aria-selected", String(i === r)))
    const row = screen.table.rows[r]
    const items =
      r === 0 && screen.inspector?.items?.length
        ? screen.inspector.items
        : cols.slice(1).map((c, i) => ({ label: c.label, value: row[i + 1], kind: c.kind }))
    const title = r === 0 && screen.inspector?.title ? screen.inspector.title : row[0]
    inspector.replaceChildren(
      h("h2", null, title),
      h(
        "dl",
        null,
        ...items.map((it) =>
          h(
            "div",
            null,
            h("dt", null, it.label),
            h("dd", null, it.kind === "status" ? label(it.value) : it.value),
          ),
        ),
      ),
      screen.inspector?.action ? h("button", "btn block", screen.inspector.action) : null,
    )
  }
  select(0)

  // Dashboard charts, when the brief asked for them: a responsive grid of accessible charts above the list.
  const charts =
    screen.charts?.length && window.replicaCharts
      ? h("section", "chartgrid", ...screen.charts.map((c) => window.replicaCharts.render(c)))
      : null
  if (charts) charts.setAttribute("aria-label", "Charts")
  const main = h(
    "main",
    "content",
    head,
    banner,
    summary,
    charts,
    filterbar,
    tablewrap,
    h("p", "foot", `Sample data · ${state.branch || "copilot/prototype"}`),
  )
  page.replaceWith(h("div", "shell", header, h("div", "body", nav, main, inspector)))
})()

// Pick & polish, inside the frame. The canvas (polish.js) turns picking on and off and sends the pins to draw; this
// side highlights what's under the pointer and reports what was picked. The frame is sandboxed without same-origin
// access, so postMessage is the only way across; messages are accepted from the parent window only.
;(function () {
  const post = (message) => parent.postMessage({ replica: "preview", ...message }, "*")
  let picking = false,
    held = false,
    drag = null
  const outline = document.createElement("div")
  outline.className = "pp-outline"
  outline.hidden = true
  const layer = document.createElement("div")
  layer.className = "pp-pins"
  document.body.append(outline, layer)
  const PICKABLE =
    "button, a, input, h1, h2, tr, th, .chart, .wf-b, .banner, .summary .fig, .seg, .filterbar, .inspector, .appbar, .navlist, .lede, .art, .bar"
  const targetOf = (node) =>
    (node instanceof Element && (node.closest(PICKABLE) || node.closest("main, .content"))) || null
  function describe(t) {
    const text = (n) => (n?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40)
    if (t.matches("button, a"))
      return `${text(t) || t.getAttribute("aria-label") || "Unnamed"} ${t.matches(".nav-item") ? "nav item" : "button"}`
    if (t.matches("input")) return `${t.placeholder || "Search"} field`
    if (t.matches("h1")) return "Page title"
    if (t.matches("h2")) return `${text(t)} heading`
    if (t.matches("th")) return `${text(t)} column`
    if (t.matches("tr")) return `${text(t.firstElementChild)} row`
    if (t.matches(".fig")) return `${text(t.querySelector("dt"))} figure`
    if (t.matches(".chart")) return `${text(t.querySelector(".ch-title"))} chart`
    if (t.classList.contains("wf-b")) return `${t.dataset.cap} block`
    return (
      {
        banner: "Banner",
        seg: "Saved views",
        filterbar: "Filter bar",
        inspector: "Details pane",
        appbar: "App header",
        navlist: "Navigation",
        lede: "Intro text",
        art: "Hero art",
        bar: "Header",
      }[
        [...t.classList].find((c) =>
          [
            "banner",
            "seg",
            "filterbar",
            "inspector",
            "appbar",
            "navlist",
            "lede",
            "art",
            "bar",
          ].includes(c),
        )
      ] || "Page"
    )
  }
  function place(box, r) {
    Object.assign(box.style, {
      left: `${r.left - 3}px`,
      top: `${r.top - 3}px`,
      width: `${r.width + 6}px`,
      height: `${r.height + 6}px`,
    })
    box.hidden = false
  }
  const anchorOf = (r) => ({
    x: Math.min(0.98, r.right / document.documentElement.clientWidth),
    y: r.top + scrollY,
  })
  const rectOf = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height })
  function pick(t) {
    const r = t.getBoundingClientRect()
    held = true
    place(outline, r)
    post({
      type: "picked",
      kind: "element",
      label: describe(t),
      rect: rectOf(r),
      anchor: anchorOf(r),
    })
  }
  addEventListener("message", (event) => {
    if (event.source !== parent) return
    const data = event.data
    if (!data || data.replica !== "polish") return
    if (data.type === "pick") {
      picking = Boolean(data.on)
      held = false
      outline.hidden = true
      document.documentElement.classList.toggle("pp-picking", picking)
    }
    if (data.type === "release") {
      held = false
      outline.hidden = true
    }
    if (data.type === "pins") {
      layer.replaceChildren(
        ...(data.pins || []).map((p) => {
          const b = document.createElement("button")
          b.type = "button"
          b.className = `pp-pin ${p.status}${p.active ? " active" : ""}`
          b.textContent = String(p.n)
          b.setAttribute("aria-label", `Open improvement ${p.n}`)
          b.style.left = `calc(${(p.x * 100).toFixed(2)}% - 12px)`
          b.style.top = `${Math.max(0, p.y - 12)}px`
          b.addEventListener("click", (event) => {
            event.stopPropagation()
            post({ type: "open", id: p.id })
          })
          return b
        }),
      )
    }
  })
  addEventListener("pointermove", (event) => {
    if (!picking || held) return
    if (drag) {
      const x = Math.min(drag.x, event.clientX),
        y = Math.min(drag.y, event.clientY)
      const w = Math.abs(event.clientX - drag.x),
        h = Math.abs(event.clientY - drag.y)
      if (w > 6 || h > 6) {
        drag.moved = true
        place(outline, { left: x, top: y, width: w, height: h, right: x + w })
        outline.classList.add("region")
      }
      return
    }
    const t = targetOf(event.target)
    if (t && !t.closest(".pp-pins")) {
      outline.classList.remove("region")
      place(outline, t.getBoundingClientRect())
    } else outline.hidden = true
  })
  addEventListener(
    "pointerdown",
    (event) => {
      if (!picking || event.target.closest(".pp-pins")) return
      event.preventDefault()
      held = false
      drag = { x: event.clientX, y: event.clientY, moved: false }
    },
    true,
  )
  addEventListener(
    "pointerup",
    (event) => {
      if (!picking || !drag) return
      const d = drag
      drag = null
      if (d.moved) {
        const x = Math.min(d.x, event.clientX),
          y = Math.min(d.y, event.clientY)
        const w = Math.abs(event.clientX - d.x),
          h = Math.abs(event.clientY - d.y)
        if (w < 8 || h < 8) {
          outline.hidden = true
          return
        }
        const r = { left: x, top: y, width: w, height: h, right: x + w }
        held = true
        post({
          type: "picked",
          kind: "region",
          label: "Selected region",
          rect: rectOf(r),
          anchor: anchorOf(r),
        })
        return
      }
      const t = targetOf(event.target)
      if (t) pick(t)
    },
    true,
  )
  // While picking, the prototype's own buttons and links don't act.
  addEventListener(
    "click",
    (event) => {
      if (picking && !event.target.closest(".pp-pins")) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
    true,
  )
  addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      post({ type: "exit" })
      return
    }
    if (
      picking &&
      event.key === "Enter" &&
      document.activeElement &&
      document.activeElement !== document.body
    ) {
      event.preventDefault()
      const t = targetOf(document.activeElement)
      if (t) pick(t)
    }
  })
})()
