// The templates that ship with the standard version. Each is a low-fidelity layout: grey blocks on a CSS grid,
// named after the Primer React component that fills them. The same definition draws the small card thumbnail and
// the full-size starter in the preview, so nobody starts from a blank canvas, and Copilot is told the layout too.
;(function () {
  // areas: CSS grid-template-areas, one string per row. blocks: area letter -> [kind, caption, count?].
  const TEMPLATES = [
    { slug: "default", name: "Default", blurb: "An app shell: header, navigation and a content area to fill.", uses: "PageLayout · NavList",
      cols: "1fr 3fr", rows: "auto 1fr", areas: ["h h", "n c"],
      blocks: { h: ["head", "PageHeader"], n: ["nav", "NavList"], c: ["text", "Content"] } },
    { slug: "saas-dashboard", name: "SaaS dashboard", blurb: "Usage, revenue and incidents at a glance, with a chart and drill-down.", uses: "PageHeader · DataTable · Banner",
      cols: "2fr 1fr", rows: "auto auto 1.3fr 1fr", areas: ["h h", "m m", "g s", "t s"],
      blocks: { h: ["head", "PageHeader"], m: ["metrics", "Key metrics", 4], g: ["chart", "Usage chart"], s: ["list", "Incidents", 5], t: ["table", "DataTable", 3] } },
    { slug: "issue-tracker", name: "Issue tracker", blurb: "Triage, label and assign work, with filters, saved views and a detail pane.", uses: "DataTable · Label · ActionMenu",
      cols: "2fr 1fr", rows: "auto auto 1fr", areas: ["h h", "b b", "l d"],
      blocks: { h: ["head", "PageHeader"], b: ["toolbar", "Filters · saved views"], l: ["list", "Issues", 6], d: ["aside", "Issue detail"] } },
    { slug: "board", name: "Project board", blurb: "Work in columns by status, with cards people drag between them.", uses: "PageHeader · Label · Avatar",
      cols: "1fr 1fr 1fr 1fr", rows: "auto auto 1fr", areas: ["h h h h", "b b b b", "w x y z"],
      blocks: { h: ["head", "PageHeader"], b: ["toolbar", "Filters"], w: ["column", "To do", 3], x: ["column", "In progress", 2], y: ["column", "In review", 2], z: ["column", "Done", 1] } },
    { slug: "admin", name: "Admin and audit log", blurb: "Members, roles and an audit log an admin can filter and export.", uses: "DataTable · Timeline · Avatar",
      cols: "1fr", rows: "auto auto 1fr", areas: ["h", "b", "t"],
      blocks: { h: ["head", "PageHeader"], b: ["toolbar", "Search · filters"], t: ["table", "Audit log", 7] } },
    { slug: "detail", name: "Record detail", blurb: "One record in depth: tabs, an activity timeline and a sidebar of fields.", uses: "UnderlineNav · Timeline · Label",
      cols: "2fr 1fr", rows: "auto auto 1fr", areas: ["h h", "u s", "a s"],
      blocks: { h: ["head", "PageHeader"], u: ["tabs", "UnderlineNav"], a: ["timeline", "Timeline", 4], s: ["aside", "Fields"] } },
    { slug: "settings", name: "Account settings", blurb: "Profile, billing, notifications and team settings in a sidebar layout.", uses: "PageLayout · NavList · FormControl",
      cols: "1fr 3fr", rows: "auto 1fr", areas: ["h h", "n f"],
      blocks: { h: ["head", "PageHeader"], n: ["nav", "NavList"], f: ["form", "FormControl", 3] } },
    { slug: "inbox", name: "Inbox", blurb: "Notifications or messages in a list, with the selected one open beside it.", uses: "NavList · ActionList · RelativeTime",
      cols: "1fr 2fr 3fr", rows: "auto 1fr", areas: ["h h h", "n l p"],
      blocks: { h: ["head", "PageHeader"], n: ["nav", "Folders"], l: ["list", "ActionList", 7], p: ["text", "Message"] } },
    { slug: "onboarding", name: "Team onboarding", blurb: "First-run setup that invites a team and connects a repository.", uses: "ProgressBar · FormControl · Timeline",
      cols: "1fr 2fr 1fr", rows: "auto auto 1fr auto", areas: [". s .", ". q .", ". f .", ". a ."],
      blocks: { s: ["steps", "ProgressBar"], q: ["title", "Step heading"], f: ["form", "FormControl", 2], a: ["footer", "Back · Continue"] } },
    { slug: "pricing", name: "Pricing and checkout", blurb: "Plans side by side, seat count and a checkout that confirms the order.", uses: "SegmentedControl · Button · Box",
      cols: "1fr 1fr 1fr", rows: "auto auto 1fr auto", areas: ["q q q", "b b b", "p p p", "x x x"],
      blocks: { q: ["title", "Heading"], b: ["segmented", "SegmentedControl"], p: ["cards", "Plans", 3], x: ["footer", "Order summary"] } },
    { slug: "docs", name: "Docs and changelog", blurb: "Product documentation with a tree of pages and a release changelog.", uses: "TreeView · NavList · Heading",
      cols: "1fr 3fr 1fr", rows: "auto 1fr", areas: ["h h h", "n a o"],
      blocks: { h: ["head", "Header"], n: ["tree", "TreeView"], a: ["text", "Article"], o: ["nav", "On this page"] } },
    { slug: "landing", name: "Feature launch", blurb: "A page that introduces a new feature: a hero, three highlights and a call to action.", uses: "Heading · Button · Box",
      cols: "1fr 1fr 1fr", rows: "1.2fr 1fr auto", areas: ["x x x", "c c c", "a a a"],
      blocks: { x: ["hero", "Hero"], c: ["cards", "Highlights", 3], a: ["footer", "Call to action"] } },
  ]

  const h = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.filter((k) => k != null)); return n }
  // A grey bar standing in for a line of text; width as a percentage.
  const line = (w, cls = "") => { const s = h("i", `wf-l ${cls}`); s.style.width = `${w}%`; return s }
  const lines = (...ws) => ws.map((w) => line(w))
  const repeat = (n, make) => Array.from({ length: n }, (_, i) => make(i))

  const KINDS = {
    head: () => [h("div", "wf-row", line(28, "wf-xl"), h("i", "wf-grow"), h("i", "wf-btn"), h("i", "wf-btn wf-primary"))],
    title: () => [line(46, "wf-xl"), line(70)],
    nav: () => repeat(6, (i) => line([70, 55, 62, 48, 58, 40][i], i === 0 ? "wf-on" : "")),
    tree: () => repeat(7, (i) => { const l = line([60, 50, 45, 55, 40, 52, 46][i]); if ([1, 2, 5].includes(i)) l.classList.add("wf-in"); return l }),
    metrics: (n) => [h("div", "wf-tiles", ...repeat(n, () => h("div", "wf-card", line(50), line(36, "wf-xl"))))],
    chart: () => [line(30), h("div", "wf-bars", ...repeat(12, (i) => { const b = h("i"); b.style.height = `${[40, 55, 48, 70, 62, 78, 66, 84, 72, 90, 80, 95][i]}%`; return b }))],
    table: (n) => [h("div", "wf-tr wf-th", ...lines(60, 40, 50, 30)), ...repeat(n, (i) => h("div", "wf-tr", ...lines([80, 70, 85, 75][i % 4], 45, 55, 35)))],
    list: (n) => repeat(n, (i) => h("div", "wf-li", h("i", "wf-dot"), h("div", "wf-stack", line([75, 60, 82, 68, 72, 58, 66][i % 7]), line([40, 32, 46, 36, 30, 44, 38][i % 7], "wf-faint")))),
    form: (n) => [...repeat(n, (i) => h("div", "wf-field", line([22, 30, 26][i % 3]), h("i", "wf-input"))), h("i", "wf-btn wf-primary")],
    cards: (n) => [h("div", "wf-tiles", ...repeat(n, (i) => h("div", `wf-card wf-tall${i === 1 ? " wf-pick" : ""}`, line(45, "wf-xl"), ...lines(80, 70, 60), h("i", "wf-grow"), h("i", "wf-btn"))))],
    text: () => [line(45, "wf-xl"), ...lines(96, 92, 88, 94, 60), h("i", "wf-gap"), ...lines(90, 94, 86, 40)],
    toolbar: () => [h("div", "wf-row", h("i", "wf-input wf-search"), h("i", "wf-pill"), h("i", "wf-pill"), h("i", "wf-pill"), h("i", "wf-grow"), h("i", "wf-btn"))],
    segmented: () => [h("div", "wf-row wf-center", h("i", "wf-seg wf-on"), h("i", "wf-seg"))],
    steps: () => [h("div", "wf-progress", h("i")), h("div", "wf-row", ...repeat(4, (i) => h("i", `wf-dot${i < 2 ? " wf-on" : ""}`)))],
    footer: () => [h("div", "wf-row", line(30), h("i", "wf-grow"), h("i", "wf-btn"), h("i", "wf-btn wf-primary"))],
    aside: () => repeat(4, (i) => h("div", "wf-field", line([30, 26, 34, 24][i], "wf-faint"), h("div", "wf-row", h("i", "wf-pill"), i % 2 ? null : h("i", "wf-pill")))),
    column: (n) => [h("div", "wf-row", line(50), h("i", "wf-grow"), h("i", "wf-count")), ...repeat(n, (i) => h("div", "wf-card", line([80, 70, 85][i % 3]), line(40, "wf-faint"), h("div", "wf-row", h("i", "wf-pill"), h("i", "wf-grow"), h("i", "wf-dot"))))],
    tabs: () => [h("div", "wf-row wf-tabs", h("i", "wf-tab wf-on"), h("i", "wf-tab"), h("i", "wf-tab"))],
    timeline: (n) => repeat(n, (i) => h("div", "wf-li wf-tl", h("i", "wf-dot"), h("div", "wf-stack", line([55, 62, 48, 58][i % 4]), h("div", "wf-card", ...lines(90, 70))))),
    hero: () => [h("div", "wf-hero", line(60, "wf-xxl"), line(44, "wf-xxl"), line(52), h("div", "wf-row wf-center", h("i", "wf-btn wf-primary"), h("i", "wf-btn")))],
  }

  // Draws a template as a grid of grey blocks. With captions, each block names its Primer component (full size).
  function wireframe(t, { captions = false } = {}) {
    const grid = h("div", `wf${captions ? " wf-captioned" : ""}`)
    grid.setAttribute("aria-hidden", captions ? "false" : "true")
    grid.style.gridTemplateColumns = t.cols
    grid.style.gridTemplateRows = t.rows
    grid.style.gridTemplateAreas = t.areas.map((r) => `"${r}"`).join(" ")
    const order = [...new Set(t.areas.join(" ").split(/\s+/).filter((a) => a !== "."))]
    for (const area of order) {
      const [kind, caption, count = 4] = t.blocks[area]
      const block = h("section", `wf-b wf-${kind}`, ...(KINDS[kind] ? KINDS[kind](count) : []).filter(Boolean))
      block.style.gridArea = area
      block.dataset.cap = caption
      if (captions) { block.prepend(h("span", "wf-cap", caption)); block.setAttribute("aria-label", caption) }
      grid.append(block)
    }
    return grid
  }
  // One line for Copilot's brief: the template and the blocks it starts from, in reading order.
  function layoutLine(t) {
    const order = [...new Set(t.areas.join(" ").split(/\s+/).filter((a) => a !== "."))]
    return `${t.name}: ${order.map((a) => t.blocks[a][1]).join(", ")}`
  }

  window.REPLICA_TEMPLATES = TEMPLATES
  window.replicaWireframe = wireframe
  window.replicaLayoutLine = layoutLine
})()
