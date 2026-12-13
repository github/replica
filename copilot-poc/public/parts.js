// Message parts for the Copilot thread, in plain DOM. The interaction follows the "message parts" model
// (as in chatcn / AI SDK UIMessage parts): a reply is a list of parts — quiet one-line tool rows that
// run and then settle with a duration, then the answer text with a caret while it is being written.
// - Thinking shows only if a wait lasts 300 ms, and once shown stays at least 400 ms, so it never flashes.
// - The caret is solid while text flows and starts a slow blink after 600 ms of quiet.
// - Every animation is static under prefers-reduced-motion (handled in CSS).
;(function () {
  const svg = (paths, cls = "") => {
    const ns = "http://www.w3.org/2000/svg"
    const node = document.createElementNS(ns, "svg")
    node.setAttribute("viewBox", "0 0 24 24")
    node.setAttribute("fill", "none")
    node.setAttribute("stroke", "currentColor")
    node.setAttribute("stroke-width", "1.6")
    node.setAttribute("stroke-linecap", "round")
    node.setAttribute("stroke-linejoin", "round")
    node.setAttribute("aria-hidden", "true")
    if (cls) node.setAttribute("class", cls)
    for (const d of paths) {
      const path = document.createElementNS(ns, "path")
      path.setAttribute("d", d)
      node.append(path)
    }
    return node
  }
  const ICONS = {
    memory: ["M7 3.5h10a1 1 0 0 1 1 1V20l-6-3.5L6 20V4.5a1 1 0 0 1 1-1Z"],
    check: ["M4 11a7 7 0 1 0 14 0 7 7 0 1 0-14 0", "m16 16 4.5 4.5", "m8.5 11 2 2 3.5-3.5"],
    branch: ["M6 4v10", "M6 18a2 2 0 1 0 0 .01", "M18 8a2 2 0 1 0 0 .01", "M18 10c0 4-6 3-12 6"],
    edit: ["m4 20 1-4L15.5 5.5a2.1 2.1 0 0 1 3 3L8 19l-4 1Z", "m13.5 7.5 3 3"],
    run: ["M4 5h16v14H4Z", "m8 10 2 2-2 2", "M12.5 14.5h3.5"],
    tool: [
      "M19.8 6.8a5.2 5.2 0 0 1-7.2 6.9l-6.2 6.2a1.6 1.6 0 0 1-2.3-2.3l6.2-6.2a5.2 5.2 0 0 1 6.9-7.2l-2.4 2.4 2.5 2.6Z",
    ],
    failed: ["M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0", "m9 9 6 6", "m15 9-6 6"],
    chevron: ["m6 9.5 6 6 6-6"],
  }
  const spinner = () => {
    const node = svg([], "spin")
    node.setAttribute("viewBox", "0 0 16 16")
    node.innerHTML =
      '<circle cx="8" cy="8" r="6.25" stroke-opacity=".2"/><path d="M8 1.75A6.25 6.25 0 0 1 14.25 8"/>'
    return node
  }
  const h = (tag, cls, ...kids) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    node.append(...kids.filter((k) => k !== null && k !== undefined))
    return node
  }

  function duration(ms, live = false) {
    if (!live && ms < 1000) return `${Math.max(1, Math.round(ms))} ms`
    const s = ms / 1000
    if (!live && s < 10) return `${s.toFixed(1)} s`
    if (s < 60) return `${live ? Math.floor(s) : Math.round(s)} s`
    return `${Math.floor(s / 60)} m ${Math.floor(s % 60)} s`
  }

  // "Thinking", shimmering. Appears only after `delay`, and stays at least `min` once seen.
  function thinking(label = "Thinking", { delay = 300, min = 400 } = {}) {
    const node = h("div", "thinking sr")
    node.setAttribute("role", "status")
    const text = h("span", "shimmer", label)
    node.append(text)
    let shownAt = 0
    const timer = setTimeout(() => {
      node.classList.remove("sr")
      shownAt = Date.now()
    }, delay)
    node.label = (value) => {
      text.textContent = value
    }
    node.stop = () =>
      new Promise((resolve) => {
        clearTimeout(timer)
        const left = shownAt ? min - (Date.now() - shownAt) : 0
        setTimeout(
          () => {
            node.remove()
            resolve()
          },
          Math.max(0, left),
        )
      })
    return node
  }

  // The writing caret: a small rounded square on the baseline.
  function caret() {
    const node = h("span", "caret")
    node.setAttribute("aria-hidden", "true")
    let idle
    node.bump = () => {
      node.classList.remove("waiting")
      clearTimeout(idle)
      idle = setTimeout(() => node.classList.add("waiting"), 600)
    }
    node.bump()
    return node
  }

  // One tool row: status glyph, title, mono detail, status label, chevron; opens to its body.
  function tool({
    icon = "tool",
    title,
    detail = "",
    running = true,
    ms,
    body = null,
    open = false,
  }) {
    const status = h("span", "tstatus")
    const label = h("span", "tlabel")
    const chevron = svg(ICONS.chevron, "tchev")
    const trigger = h(
      "button",
      "trow",
      status,
      h("span", "ttitle", h("span", "tname", title), detail ? h("span", "tdetail", detail) : null),
      label,
      chevron,
    )
    trigger.type = "button"
    const panel = h("div", "tpanel", h("div", "tinner", body ?? h("p", "tempty", "No details.")))
    const node = h("div", "tool", trigger, panel)
    trigger.setAttribute("aria-expanded", String(open))
    if (open) node.classList.add("open")
    trigger.addEventListener("click", () => {
      const next = !node.classList.contains("open")
      node.classList.toggle("open", next)
      trigger.setAttribute("aria-expanded", String(next))
    })

    let started = Date.now()
    let tick
    const set = (key, glyph, text, tone = "") => {
      status.className = `tstatus ${tone}`
      const swap = h("span", "tglyph", glyph)
      swap.dataset.key = key
      status.replaceChildren(swap)
      label.textContent = text
      label.className = `tlabel ${tone === "red" ? "red" : ""}`
    }
    node.run = () => {
      started = Date.now()
      set("running", spinner(), "Running", "blue")
      clearInterval(tick)
      tick = setInterval(() => {
        const e = Date.now() - started
        if (e >= 1000) label.textContent = duration(e, true)
      }, 1000)
      return node
    }
    node.done = (took = Date.now() - started) => {
      clearInterval(tick)
      set("done", svg(ICONS[icon] ?? ICONS.tool), duration(took))
      return node
    }
    // The label stays short ("Failed"); a longer reason gets its own line under the row so it never covers the title.
    node.fail = (text = "Failed") => {
      clearInterval(tick)
      set("failed", svg(ICONS.failed), "Failed", "red")
      node.querySelector(".tfail")?.remove()
      if (text !== "Failed") trigger.after(h("p", "tfail", text))
      return node
    }
    if (running) node.run()
    else node.done(ms ?? 0)
    return node
  }

  const group = (...rows) => h("div", "steps", ...rows)

  window.parts = { thinking, caret, tool, group, duration }
})()
