// Pick & polish: Replica's improvement notes and threads (hub/client/features/prototype-canvas-improvement-notes and
// -threads), rebuilt in plain JS for the proof of concept. Pick an element or drag a region in the preview, write
// what should change, and Copilot fixes it. Notes live in this browser (localStorage), one list per conversation.
//
// The preview is a sandboxed frame without same-origin access, so picking happens inside it (preview.js) and the two
// sides talk with postMessage. Messages are only accepted from the frame's own window.
;(() => {
  const KEY = "replica-poc-notes"
  const COPY = {
    title: "Pick & polish",
    hint: "Click an element or drag a rectangle in the preview. Tab to an element and press Enter to pick it. Escape stops.",
    label: "What should change?",
    placeholder: "Describe the improvement you want Copilot to make…",
    discardTitle: "Discard your unsaved note?",
    discardBody: "Your saved notes will stay unchanged.",
    empty: "No improvements in this view.",
    interruptedTitle: "Fix was interrupted",
    interruptedBody: (n) =>
      `${n === 1 ? "1 note was" : `${n} notes were`} not fixed because the Copilot turn stopped. Resume sends ${n === 1 ? "it" : "them"} to Copilot again.`,
    followUps: (n) => `${n} ${n === 1 ? "follow-up" : "follow-ups"}`,
    copilotDone: (branch) =>
      `Made this change on \`${branch}\`. Check the preview, then mark it resolved or ask for a follow-up.`,
  }
  const STATUS = {
    open: "Open",
    sent: "In progress",
    ready: "Ready to review",
    blocked: "Blocked",
    resolved: "Resolved",
  }
  const P = {
    target:
      '<circle cx="8" cy="8" r="5.25" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/><path stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M8 .75v2.5M8 12.75v2.5M.75 8h2.5M12.75 8h2.5"/>',
    x: '<path fill="currentColor" d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/>',
    kebab:
      '<path fill="currentColor" d="M8 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM1.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm13 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"/>',
    sparkle:
      '<path fill="currentColor" d="M8 .5l1.7 4.3a2 2 0 0 0 1.1 1.1L15 7.5l-4.2 1.6a2 2 0 0 0-1.1 1.1L8 14.5l-1.7-4.3a2 2 0 0 0-1.1-1.1L1 7.5l4.2-1.6a2 2 0 0 0 1.1-1.1Z"/>',
    reply:
      '<path fill="currentColor" d="M6.78 1.97a.75.75 0 0 1 0 1.06L3.81 6h6.44A4.75 4.75 0 0 1 15 10.75v2.5a.75.75 0 0 1-1.5 0v-2.5a3.25 3.25 0 0 0-3.25-3.25H3.81l2.97 2.97a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L1.47 7.28a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0Z"/>',
    back: '<path fill="currentColor" d="M7.78 12.53a.75.75 0 0 1-1.06 0L2.47 8.28a.75.75 0 0 1 0-1.06l4.25-4.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L4.81 7h7.44a.75.75 0 0 1 0 1.5H4.81l2.97 2.97a.75.75 0 0 1 0 1.06Z"/>',
    down: '<path fill="currentColor" d="M12.78 5.22a.749.749 0 0 1 0 1.06l-4.25 4.25a.749.749 0 0 1-1.06 0L3.22 6.28a.749.749 0 1 1 1.06-1.06L8 8.939l3.72-3.719a.749.749 0 0 1 1.06 0Z"/>',
    check:
      '<path fill="currentColor" d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/>',
    undo: '<path fill="currentColor" d="M1.22 6.28a.749.749 0 0 1 0-1.06l3.5-3.5a.749.749 0 1 1 1.06 1.06L3.561 5h7.188l.001.007L10.749 5c.058 0 .116.007.171.019A4.501 4.501 0 0 1 10.5 14H8.796a.75.75 0 0 1 0-1.5H10.5a3 3 0 1 0 0-6H3.561L5.78 8.72a.749.749 0 1 1-1.06 1.06Z"/>',
    trash:
      '<path fill="currentColor" d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75ZM4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.748 1.748 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.575l-.66-6.6a.75.75 0 1 1 1.492-.15ZM6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25Z"/>',
    comment:
      '<path fill="currentColor" d="M1 2.75C1 1.784 1.784 1 2.75 1h10.5c.966 0 1.75.784 1.75 1.75v7.5A1.75 1.75 0 0 1 13.25 12H9.06l-2.573 2.573A1.458 1.458 0 0 1 4 13.543V12H2.75A1.75 1.75 0 0 1 1 10.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h4.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"/>',
  }
  const icon = (name) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    s.setAttribute("viewBox", "0 0 16 16")
    s.setAttribute("aria-hidden", "true")
    s.classList.add("ic")
    s.innerHTML = P[name]
    return s
  }
  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props)
    n.append(...kids.filter((k) => k != null && k !== false))
    return n
  }
  const initials = (login) =>
    (login || "?")
      .replace(/[^a-z0-9]/gi, "")
      .slice(0, 2)
      .toUpperCase()
  const hue = (login) => [...(login || "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 210)
  function avatar(who) {
    if (who === "copilot")
      return el("span", { className: "ppav ppbot", ariaHidden: "true" }, icon("sparkle"))
    const a = el("span", { className: "ppav", ariaHidden: "true", textContent: initials(who) })
    a.style.setProperty("--h", hue(who))
    return a
  }
  function statusLabel(status) {
    if (status === "open") return null
    return el("span", { className: `pplabel ${status}`, textContent: STATUS[status] })
  }
  const loadAll = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) || "{}")
    } catch {
      return {}
    }
  }
  const saveAll = (all) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(all))
    } catch {
      /* private mode: notes last for this visit */
    }
  }

  // frame: the preview iframe · viewport: its positioned parent · toolbar: where the buttons go · session(): the
  // current conversation · me(): the signed-in person · enabled(): whether picking is allowed now · route(): the
  // preview's route · branch(): the prototype branch · onFix(notes): asks Copilot to fix them (throws if it stops).
  window.createPolish = function createPolish({
    onChange,
    frame,
    viewport,
    toolbar,
    session,
    me,
    enabled,
    route,
    branch,
    onFix,
  }) {
    let memory = {} // fallback when localStorage is unavailable
    let picking = false,
      open = false,
      view = "active",
      threadId = null,
      draft = null,
      menu = null,
      confirmBox = null
    let selected = new Set(),
      interrupted = []
    const id = () => session()?.id
    const notes = () => (id() ? (loadAll()[id()] ?? memory[id()] ?? []) : [])
    function store(list) {
      const all = loadAll()
      all[id()] = list
      memory[id()] = list
      saveAll(all)
      render()
      onChange?.()
    }
    const update = (ids, change) =>
      store(notes().map((n) => (ids.includes(n.id) ? { ...n, ...change(n) } : n)))
    const login = () => me()?.login ?? "you"

    // ---------- toolbar: Pick & polish + open notes ----------
    const pickBtn = el(
      "button",
      { type: "button", className: "ppbtn", id: "pickbtn" },
      icon("target"),
      el("span", { textContent: COPY.title }),
    )
    pickBtn.setAttribute("aria-pressed", "false")
    const notesBtn = el(
      "button",
      { type: "button", className: "ppbtn ppnotesbtn", id: "notesbtn" },
      icon("comment"),
      el("span", { className: "ppcount" }),
    )
    ;(toolbar.querySelector(".url") ?? toolbar.firstChild).after(pickBtn, notesBtn)
    pickBtn.addEventListener("click", () => setPicking(!picking))
    notesBtn.addEventListener("click", () => setOpen(!open))

    const hint = el(
      "div",
      { className: "pphint", role: "status", hidden: true },
      el("span", { textContent: COPY.hint }),
      el("button", {
        type: "button",
        className: "btn small",
        textContent: "Done",
        onclick: () => setPicking(false),
      }),
    )
    const live = el("div", { className: "sr", ariaLive: "polite" })
    const panel = el("aside", { className: "pppanel", hidden: true, ariaLabel: COPY.title })
    viewport.append(hint, panel, live)
    const say = (text) => {
      live.textContent = ""
      setTimeout(() => {
        live.textContent = text
      }, 30)
    }

    function setPicking(on) {
      if (on && !enabled()) return
      picking = on
      pickBtn.setAttribute("aria-pressed", String(on))
      hint.hidden = !on
      viewport.classList.toggle("picking", on)
      tell({ type: "pick", on })
      if (on) frame.focus()
    }
    function setOpen(on) {
      open = on
      panel.hidden = !on
      notesBtn.setAttribute("aria-expanded", String(on))
      if (!on) {
        threadId = null
        selected.clear()
        closeMenu()
      }
      render()
      if (on) panel.querySelector("button")?.focus()
    }

    // ---------- talking to the frame ----------
    const tell = (message) =>
      frame.contentWindow?.postMessage({ replica: "polish", ...message }, "*")
    function sendPins() {
      tell({
        type: "pins",
        pins: notes()
          .filter((n) => n.status !== "resolved")
          .map((n) => ({
            id: n.id,
            n: n.n,
            x: n.anchor.x,
            y: n.anchor.y,
            status: n.status,
            who: initials(n.login),
            active: n.id === threadId,
          })),
      })
    }
    frame.addEventListener("load", () => {
      sendPins()
      tell({ type: "pick", on: picking })
    })
    window.addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow) return
      const data = event.data
      if (!data || data.replica !== "preview") return
      if (data.type === "picked" && picking) startDraft(data)
      if (data.type === "exit") {
        if (draft) cancelDraft()
        else setPicking(false)
      }
      if (data.type === "open") {
        setOpen(true)
        openThread(String(data.id))
      }
    })

    // ---------- the note composer, beside what was picked ----------
    function startDraft(pick) {
      closeDraftBox()
      const text = el("textarea", {
        id: "ppnote",
        rows: 3,
        maxLength: 2000,
        placeholder: COPY.placeholder,
      })
      const error = el("p", { className: "pperror", role: "alert", hidden: true })
      const box = el(
        "form",
        { className: "ppcomposer", ariaLabel: "Add improvement note" },
        el(
          "p",
          { className: "pptarget" },
          el("strong", { textContent: pick.label }),
          " · ",
          el("code", { textContent: route() }),
        ),
        el("label", { htmlFor: "ppnote", textContent: COPY.label }),
        text,
        error,
        el(
          "div",
          { className: "ppactions" },
          el("button", {
            type: "button",
            className: "btn small",
            textContent: "Cancel",
            onclick: () => cancelDraft(),
          }),
          el("span", { className: "grow" }),
          el("button", {
            type: "submit",
            className: "btn small",
            textContent: "Save",
            value: "save",
          }),
          el("button", {
            type: "submit",
            className: "btn small primary",
            textContent: "Fix now",
            value: "fix",
          }),
        ),
      )
      const vw = viewport.clientWidth,
        vh = viewport.clientHeight,
        w = Math.min(320, vw - 24)
      box.style.width = `${w}px`
      box.style.left = `${Math.max(12, Math.min(vw - w - 12, pick.rect.x))}px`
      const below = pick.rect.y + pick.rect.h + 10
      box.style.top = `${Math.max(12, below + 210 > vh ? pick.rect.y - 220 : below)}px`
      box.addEventListener("submit", (event) => {
        event.preventDefault()
        const body = text.value.trim()
        if (!body) {
          error.textContent = "Write what should change first."
          error.hidden = false
          text.focus()
          return
        }
        const list = notes()
        const note = {
          id: crypto.randomUUID(),
          n: list.reduce((m, x) => Math.max(m, x.n), 0) + 1,
          login: login(),
          body,
          target: pick.label,
          kind: pick.kind,
          route: route(),
          anchor: pick.anchor,
          status: "open",
          thread: [],
          at: Date.now(),
        }
        store([...list, note])
        closeDraftBox()
        setPicking(false)
        say("Note added.")
        // The review panel opens either way, so the note's progress (sent, ready to review) is in view.
        setOpen(true)
        if (event.submitter?.value === "fix") fix([note.id])
      })
      box.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          cancelDraft()
        }
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          box.requestSubmit(box.querySelector('[value="save"]'))
        }
      })
      draft = box
      viewport.append(box)
      text.focus()
    }
    function closeDraftBox() {
      draft?.remove()
      draft = null
    }
    function cancelDraft() {
      if (!draft) return
      const text = draft.querySelector("textarea")
      if (!text.value.trim()) {
        closeDraftBox()
        tell({ type: "release" })
        return
      }
      if (draft.querySelector(".ppdiscard")) return
      const ask = el(
        "div",
        { className: "ppdiscard", role: "alertdialog", ariaLabel: COPY.discardTitle },
        el("strong", { textContent: COPY.discardTitle }),
        el("p", { textContent: COPY.discardBody }),
        el(
          "div",
          { className: "ppactions" },
          el("button", {
            type: "button",
            className: "btn small",
            textContent: "Keep writing",
            onclick: () => {
              ask.remove()
              text.focus()
            },
          }),
          el("button", {
            type: "button",
            className: "btn small danger",
            textContent: "Discard draft",
            onclick: () => {
              closeDraftBox()
              tell({ type: "release" })
            },
          }),
        ),
      )
      draft.append(ask)
      ask.querySelector("button").focus()
    }

    // ---------- fixing ----------
    let fixing = false
    async function fix(ids) {
      if (fixing || !ids.length) return
      fixing = true
      interrupted = []
      selected.clear()
      update(ids, () => ({ status: "sent" }))
      setPicking(false)
      try {
        await onFix(notes().filter((n) => ids.includes(n.id)))
        const text = COPY.copilotDone(branch())
        update(ids, (n) => ({
          status: "ready",
          thread: [...n.thread, { who: "copilot", text, at: Date.now() }],
        }))
        say(`${ids.length === 1 ? "1 note is" : `${ids.length} notes are`} ready to review.`)
      } catch {
        update(ids, () => ({ status: "open" }))
        interrupted = ids
        setOpen(true)
      } finally {
        fixing = false
        render()
      }
    }
    const pending = () => notes().filter((n) => n.status === "open" || n.status === "blocked")

    // ---------- menus and confirmations ----------
    function closeMenu() {
      menu?.remove()
      menu = null
    }
    function openMenu(anchor, items) {
      closeMenu()
      const list = el("div", { className: "ppmenu", role: "menu" })
      for (const item of items) {
        const b = el(
          "button",
          {
            type: "button",
            role: "menuitem",
            className: `ppmi${item.danger ? " danger" : ""}`,
            onclick: () => {
              closeMenu()
              item.run()
            },
          },
          item.icon ? icon(item.icon) : null,
          el("span", { textContent: item.label }),
        )
        if (item.checked !== undefined) {
          b.setAttribute("role", "menuitemradio")
          b.setAttribute("aria-checked", String(item.checked))
        }
        list.append(b)
      }
      list.addEventListener("keydown", (event) => {
        const buttons = [...list.querySelectorAll("button")],
          at = buttons.indexOf(document.activeElement)
        if (event.key === "Escape") {
          event.preventDefault()
          closeMenu()
          anchor.focus()
        }
        if (event.key === "ArrowDown") {
          event.preventDefault()
          buttons[(at + 1) % buttons.length].focus()
        }
        if (event.key === "ArrowUp") {
          event.preventDefault()
          buttons[(at - 1 + buttons.length) % buttons.length].focus()
        }
      })
      const a = anchor.getBoundingClientRect(),
        p = panel.getBoundingClientRect()
      list.style.top = `${a.bottom - p.top + 4}px`
      list.style.right = `${Math.max(8, p.right - a.right)}px`
      if (a.bottom > p.bottom - 160) {
        list.style.top = ""
        list.style.bottom = `${p.bottom - a.top + 4}px`
      }
      panel.append(list)
      menu = list
      anchor.setAttribute("aria-expanded", "true")
      const close = (event) => {
        if (!list.contains(event.target) && event.target !== anchor) {
          closeMenu()
          document.removeEventListener("pointerdown", close, true)
        }
      }
      document.addEventListener("pointerdown", close, true)
      list.querySelector("button")?.focus()
    }
    function confirmThen({ title, body, action, run }) {
      confirmBox?.remove()
      const box = el(
        "div",
        { className: "ppconfirm", role: "alertdialog", ariaLabel: title },
        el("strong", { textContent: title }),
        body ? el("p", { textContent: body }) : null,
        el(
          "div",
          { className: "ppactions" },
          el("button", {
            type: "button",
            className: "btn small",
            textContent: "Cancel",
            onclick: () => {
              box.remove()
              confirmBox = null
            },
          }),
          el("button", {
            type: "button",
            className: "btn small danger",
            textContent: action,
            onclick: () => {
              box.remove()
              confirmBox = null
              run()
            },
          }),
        ),
      )
      box.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          box.remove()
          confirmBox = null
        }
      })
      confirmBox = box
      panel.append(box)
      box.querySelector("button").focus()
    }
    const remove = (ids) => {
      store(notes().filter((n) => !ids.includes(n.id)))
      ids.forEach((i) => selected.delete(i))
      if (ids.includes(threadId)) threadId = null
      say(ids.length === 1 ? "Improvement deleted." : `${ids.length} improvements deleted.`)
    }
    const resolve = (ids) => {
      update(ids, () => ({ status: "resolved" }))
      ids.forEach((i) => selected.delete(i))
      say(ids.length === 1 ? "Marked as resolved." : `${ids.length} notes marked as resolved.`)
    }
    const reopen = (ids) => {
      update(ids, () => ({ status: "open" }))
      ids.forEach((i) => selected.delete(i))
      say("Returned to active.")
    }
    const deleteOne = (note) =>
      confirmThen({
        title: "Delete this improvement?",
        body: note.body,
        action: "Delete",
        run: () => remove([note.id]),
      })

    // ---------- the panel ----------
    function openThread(noteId) {
      threadId = noteId
      selected.clear()
      render()
      panel.querySelector(".ppthread textarea")?.focus()
    }
    function render() {
      const list = notes()
      const active = list.filter((n) => n.status !== "resolved")
      notesBtn.hidden = !list.length
      notesBtn.querySelector(".ppcount").textContent = String(active.length)
      notesBtn.setAttribute("aria-label", `Open improvement notes (${active.length})`)
      pickBtn.disabled = !enabled()
      pickBtn.title = enabled()
        ? "Pick something in the preview and tell Copilot what should change"
        : "Start a conversation first, then pick and polish its preview"
      sendPins()
      if (!open) return
      closeMenu()
      const keepConfirm = confirmBox
      panel.replaceChildren()
      if (keepConfirm) panel.append(keepConfirm)
      const note = list.find((n) => n.id === threadId)
      panel.prepend(...(note ? threadView(note) : listView(list)))
    }
    function header() {
      return el(
        "div",
        { className: "pphead" },
        el("h2", { textContent: COPY.title }),
        el(
          "button",
          {
            type: "button",
            className: "tiny",
            ariaLabel: "Close improvements",
            onclick: () => setOpen(false),
          },
          icon("x"),
        ),
      )
    }
    function listView(list) {
      const shown = list.filter((n) =>
        view === "active" ? n.status !== "resolved" : n.status === "resolved",
      )
      const pend = pending()
      const ready = list.filter((n) => n.status === "ready")
      const filter = el(
        "button",
        { type: "button", className: "btn small ppfilter", ariaLabel: "Filter improvement notes" },
        el("span", { textContent: view === "active" ? "Active notes" : "Resolved" }),
        icon("down"),
      )
      filter.setAttribute("aria-haspopup", "menu")
      filter.addEventListener("click", () =>
        openMenu(filter, [
          {
            label: "Active notes",
            checked: view === "active",
            run: () => {
              view = "active"
              selected.clear()
              render()
            },
          },
          {
            label: "Resolved",
            checked: view === "resolved",
            run: () => {
              view = "resolved"
              selected.clear()
              render()
            },
          },
        ]),
      )
      const fixAll = el(
        "button",
        {
          type: "button",
          className: "btn small primary ppfix",
          disabled: !pend.length || fixing || view !== "active",
          onclick: () => fix(pend.map((n) => n.id)),
        },
        icon("sparkle"),
        el("span", { textContent: fixing ? "Fixing…" : "Fix all" }),
        el("span", { className: "ppbadge", textContent: String(pend.length) }),
      )
      fixAll.setAttribute(
        "aria-label",
        `Fix all, ${pend.length} pending ${pend.length === 1 ? "request" : "requests"}`,
      )
      const more = el(
        "button",
        { type: "button", className: "tiny ppmore", ariaLabel: "Actions for all notes" },
        icon("kebab"),
      )
      more.setAttribute("aria-haspopup", "menu")
      const resolvedCount = list.filter((n) => n.status === "resolved").length
      more.disabled = view === "active" ? !ready.length : !resolvedCount
      more.addEventListener("click", () =>
        openMenu(
          more,
          view === "active"
            ? [
                {
                  label: `Resolve all ready to review (${ready.length})`,
                  icon: "check",
                  run: () => resolve(ready.map((n) => n.id)),
                },
              ]
            : [
                {
                  label: "Delete all",
                  icon: "trash",
                  danger: true,
                  run: () =>
                    confirmThen({
                      title: "Delete all resolved improvements?",
                      body: `This permanently deletes ${resolvedCount} resolved ${resolvedCount === 1 ? "improvement" : "improvements"}.`,
                      action: "Delete all",
                      run: () =>
                        remove(list.filter((n) => n.status === "resolved").map((n) => n.id)),
                    }),
                },
              ],
        ),
      )
      const parts = [
        header(),
        el(
          "div",
          { className: "pptools" },
          filter,
          el("span", { className: "grow" }),
          view === "active" ? fixAll : null,
          more,
        ),
      ]
      const gone = interrupted.filter((i) => list.some((n) => n.id === i))
      if (gone.length && view === "active") {
        parts.push(
          el(
            "div",
            { className: "ppbanner", role: "alert" },
            el("strong", { textContent: COPY.interruptedTitle }),
            el("p", { textContent: COPY.interruptedBody(gone.length) }),
            el(
              "div",
              { className: "ppactions" },
              el("button", {
                type: "button",
                className: "btn small",
                textContent: "Dismiss",
                onclick: () => {
                  interrupted = []
                  render()
                },
              }),
              el("button", {
                type: "button",
                className: "btn small primary",
                textContent: "Resume",
                onclick: () => fix(gone),
              }),
            ),
          ),
        )
      }
      if (!shown.length)
        parts.push(
          el("p", {
            className: "ppempty",
            textContent:
              view === "active" ? `${COPY.empty} Use Pick & polish to add one.` : COPY.empty,
          }),
        )
      else
        parts.push(
          el(
            "ul",
            {
              className: "pplist",
              ariaLabel: view === "active" ? "Active notes" : "Resolved notes",
            },
            ...shown.map(row),
          ),
        )
      if (selected.size) parts.push(selectionBar(list))
      return parts
    }
    function row(note) {
      const on = selected.has(note.id)
      const box = el("input", {
        type: "checkbox",
        className: "ppcheck",
        checked: on,
        ariaLabel: `Select note: ${note.body}`,
      })
      box.addEventListener("change", () => {
        box.checked ? selected.add(note.id) : selected.delete(note.id)
        render()
        panel.querySelector(`[data-id="${note.id}"] .ppcheck`)?.focus()
      })
      const follow = note.thread.filter((m) => m.who !== "copilot").length
      const opener = el(
        "button",
        {
          type: "button",
          className: "ppopen",
          ariaLabel: `Open improvement ${note.n}: ${note.body}`,
          onclick: () => openThread(note.id),
        },
        el(
          "span",
          { className: "ppwho" },
          el("strong", { textContent: note.login }),
          statusLabel(note.status),
        ),
        el("span", { className: "ppbody", textContent: note.body }),
        el(
          "span",
          { className: "ppmeta" },
          el("span", { textContent: note.target }),
          " · ",
          el("code", { textContent: note.route }),
        ),
        follow
          ? el(
              "span",
              { className: "ppfollow" },
              icon("reply"),
              el("span", { textContent: COPY.followUps(follow) }),
            )
          : null,
      )
      const kebab = el(
        "button",
        { type: "button", className: "tiny", ariaLabel: "Improvement actions" },
        icon("kebab"),
      )
      kebab.setAttribute("aria-haspopup", "menu")
      kebab.addEventListener("click", () =>
        openMenu(
          kebab,
          note.status === "resolved"
            ? [
                { label: "Return to active", icon: "undo", run: () => reopen([note.id]) },
                {
                  label: "Delete improvement",
                  icon: "trash",
                  danger: true,
                  run: () => deleteOne(note),
                },
              ]
            : [
                ...(note.status === "open" || note.status === "blocked"
                  ? [{ label: "Fix now", icon: "sparkle", run: () => fix([note.id]) }]
                  : []),
                { label: "Mark as resolved", icon: "check", run: () => resolve([note.id]) },
                {
                  label: "Delete improvement",
                  icon: "trash",
                  danger: true,
                  run: () => deleteOne(note),
                },
              ],
        ),
      )
      const li = el(
        "li",
        { className: `ppnote${on ? " selected" : ""}${selected.size ? " selecting" : ""}` },
        el("span", { className: "pplead" }, avatar(note.login), box),
        opener,
        kebab,
      )
      li.dataset.id = note.id
      return li
    }
    function selectionBar(list) {
      const ids = [...selected].filter((i) => list.some((n) => n.id === i))
      const chosen = list.filter((n) => ids.includes(n.id))
      const fixable = chosen.filter((n) => n.status === "open" || n.status === "blocked")
      const resolvable = chosen.filter((n) => n.status !== "resolved")
      const more = el(
        "button",
        { type: "button", className: "tiny", ariaLabel: "Actions for selected notes" },
        icon("kebab"),
      )
      more.setAttribute("aria-haspopup", "menu")
      more.addEventListener("click", () =>
        openMenu(more, [
          ...(view === "resolved"
            ? [{ label: "Return to active", icon: "undo", run: () => reopen(ids) }]
            : []),
          {
            label: "Delete improvement",
            icon: "trash",
            danger: true,
            run: () =>
              confirmThen({
                title: "Delete selected notes?",
                body: `This permanently deletes ${ids.length} selected ${ids.length === 1 ? "note" : "notes"}.`,
                action: "Delete",
                run: () => remove(ids),
              }),
          },
        ]),
      )
      return el(
        "div",
        { className: "ppselection", role: "group", ariaLabel: "Selected notes" },
        el(
          "p",
          {},
          `${ids.length} selected `,
          el("button", {
            type: "button",
            className: "linkish",
            textContent: "(clear selection)",
            onclick: () => {
              selected.clear()
              render()
            },
          }),
        ),
        el(
          "div",
          { className: "ppactions" },
          view === "active"
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn small primary",
                  disabled: !fixable.length || fixing,
                  onclick: () => fix(fixable.map((n) => n.id)),
                },
                "Fix selected ",
                el("span", { className: "ppbadge", textContent: String(fixable.length) }),
              )
            : null,
          view === "active"
            ? el(
                "button",
                {
                  type: "button",
                  className: "btn small",
                  disabled: !resolvable.length,
                  onclick: () => resolve(resolvable.map((n) => n.id)),
                },
                "Mark as resolved ",
                el("span", { className: "ppbadge muted", textContent: String(resolvable.length) }),
              )
            : null,
          el("span", { className: "grow" }),
          more,
        ),
      )
    }
    function threadView(note) {
      const messages = el(
        "ol",
        { className: "ppmessages", ariaLabel: "Conversation" },
        message({ who: note.login, text: note.body, at: note.at }),
        ...note.thread.map(message),
      )
      const reply = el("textarea", {
        id: "ppreply",
        rows: 2,
        maxLength: 2000,
        placeholder: "Request a follow-up change",
      })
      const error = el("p", { className: "pperror", role: "alert", hidden: true })
      const form = el(
        "form",
        { className: "ppreply" },
        el("label", { htmlFor: "ppreply", textContent: "Follow-up" }),
        reply,
        error,
        el(
          "div",
          { className: "ppactions" },
          note.status !== "resolved"
            ? el(
                "button",
                { type: "button", className: "btn small", onclick: () => resolve([note.id]) },
                icon("check"),
                "Mark as resolved",
              )
            : el(
                "button",
                { type: "button", className: "btn small", onclick: () => reopen([note.id]) },
                icon("undo"),
                "Return to active",
              ),
          el("span", { className: "grow" }),
          note.status === "open" || note.status === "blocked"
            ? el("button", {
                type: "button",
                className: "btn small",
                disabled: fixing,
                onclick: () => fix([note.id]),
                textContent: "Fix now",
              })
            : null,
          el("button", {
            type: "submit",
            className: "btn small primary",
            textContent: "Add follow-up",
            title: /Mac/.test(navigator.platform)
              ? "Add follow-up (⌘Enter)"
              : "Add follow-up (Ctrl+Enter)",
          }),
        ),
      )
      form.addEventListener("submit", (event) => {
        event.preventDefault()
        const text = reply.value.trim()
        if (!text) {
          error.textContent = "Write the follow-up first."
          error.hidden = false
          reply.focus()
          return
        }
        update([note.id], (n) => ({
          status: "open",
          thread: [...n.thread, { who: login(), text, at: Date.now() }],
        }))
        say("Follow-up added.")
        panel.querySelector(".ppthread textarea")?.focus()
      })
      reply.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault()
          form.requestSubmit()
        }
      })
      const back = el(
        "button",
        {
          type: "button",
          className: "tiny",
          ariaLabel: "Close improvement",
          onclick: () => {
            threadId = null
            render()
          },
        },
        icon("back"),
      )
      return [
        el(
          "div",
          { className: "pphead" },
          back,
          el("h2", { textContent: `Improvement ${note.n}` }),
          statusLabel(note.status) ??
            el("span", { className: "pplabel open", textContent: STATUS.open }),
          el("span", { className: "grow" }),
          el(
            "button",
            {
              type: "button",
              className: "tiny",
              ariaLabel: "Close improvements",
              onclick: () => setOpen(false),
            },
            icon("x"),
          ),
        ),
        el(
          "div",
          { className: "ppthread" },
          el(
            "p",
            { className: "ppquote" },
            el("span", { textContent: note.target }),
            " · ",
            el("code", { textContent: note.route }),
          ),
          messages,
          form,
        ),
      ]
    }
    function message(m) {
      const name = m.who === "copilot" ? "Copilot" : m.who
      const time = new Date(m.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      const body = el("p", { className: "ppmsgbody" })
      // Copilot's reply may name the branch in backticks; show that as code, everything else as text.
      String(m.text)
        .split(/(`[^`]+`)/)
        .forEach((part) =>
          body.append(
            part.startsWith("`") && part.endsWith("`")
              ? el("code", { textContent: part.slice(1, -1) })
              : part,
          ),
        )
      return el(
        "li",
        { className: `ppmsg${m.who === "copilot" ? " ppbot" : ""}` },
        avatar(m.who),
        el(
          "div",
          {},
          el(
            "p",
            { className: "ppwho" },
            el("strong", { textContent: name }),
            el("span", { className: "faint", textContent: time }),
          ),
          body,
        ),
      )
    }

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && picking && !draft && !menu && !confirmBox) setPicking(false)
    })
    render()
    return {
      // Notes not yet resolved: Create PR waits until there are none.
      unresolved: () => notes().filter((n) => n.status !== "resolved").length,
      refresh() {
        if (!enabled()) setPicking(false)
        if (threadId && !notes().some((n) => n.id === threadId)) threadId = null
        render()
      },
      stop() {
        setPicking(false)
        closeDraftBox()
        setOpen(false)
      },
    }
  }
})()
