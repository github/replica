const STORAGE_KEY = "replica-welcome-agent"
const AUTHORIZATION_KEY = "replica-welcome-authorization"
const fragmentAuthorization = new URLSearchParams(window.location.hash.slice(1)).get(
  "authorization",
)
if (fragmentAuthorization) {
  sessionStorage.setItem(AUTHORIZATION_KEY, fragmentAuthorization)
  window.history.replaceState(null, "", window.location.pathname + window.location.search)
}
const authorization = fragmentAuthorization || sessionStorage.getItem(AUTHORIZATION_KEY)
const browserEffects = {
  request: (input, init = {}) => {
    const headers = new Headers(init.headers)
    if (authorization) headers.set("Authorization", `Bearer ${authorization}`)
    return fetch(input, { ...init, headers })
  },
  readAgent: () => localStorage.getItem(STORAGE_KEY),
  saveAgent: (agent) => localStorage.setItem(STORAGE_KEY, agent),
  writeClipboard: (text) => navigator.clipboard.writeText(text),
}
const AGENTS = {
  "copilot-app": {
    name: "GitHub Copilot app",
    button: "Open in Copilot app",
    opened: "The Copilot app has the prompt ready. Review it, then send it.",
  },
  vscode: {
    name: "VS Code",
    button: "Open in VS Code",
    opened: "VS Code is opening this checkout with the prompt in Copilot Chat.",
  },
  "copilot-cli": {
    name: "Copilot CLI",
    button: "Open in Copilot CLI",
    opened: "A terminal is opening with Copilot CLI and the prompt.",
  },
}

const actionList = document.querySelector(".actions")
const loadError = document.querySelector(".load-error")
const template = document.querySelector("#action-template")
let defaultAgent = "copilot-app"
let effects
let detected = {}
let actionIds = []
const done = new Set()

let progressLoaded = false

function applyProgress(progress) {
  const finished = Object.keys(progress).filter((id) => progress[id] && !done.has(id))
  done.clear()
  for (const [id, isDone] of Object.entries(progress)) if (isDone) done.add(id)
  updateSteps()
  // Celebrate steps that finish while the page is open, not ones already done on load.
  if (progressLoaded) for (const id of finished) celebrate(id)
  progressLoaded = true
}

const CONFETTI_COLORS = [
  "#ff3b6b",
  "#ff8a00",
  "#ffd400",
  "#3ddc84",
  "#00c2ff",
  "#3d5afe",
  "#b14dff",
  "#ff4dd2",
]

// The finished step stays open briefly while its check mark pops and confetti fills the page.
function celebrate(id) {
  const item = actionList.querySelector(`[data-id="${id}"]`)
  if (!item) return
  item.dataset.celebrating = "true"
  setTimeout(() => delete item.dataset.celebrating, 1600)
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return

  const icon = item.querySelector(".action__number svg")
  icon?.animate(
    [
      { transform: "scale(0.4)", opacity: 0 },
      { transform: "scale(1.35)", opacity: 1, offset: 0.6 },
      { transform: "scale(1)" },
    ],
    { duration: 500, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
  )
  const origin = (icon ?? item).getBoundingClientRect()
  launchConfetti(origin.left + origin.width / 2, origin.top + origin.height / 2)
}

function launchConfetti(x, y) {
  const canvas = document.createElement("canvas")
  canvas.className = "confetti"
  canvas.setAttribute("aria-hidden", "true")
  document.body.append(canvas)
  const context = canvas.getContext("2d")
  const ratio = window.devicePixelRatio || 1
  const width = window.innerWidth
  const height = window.innerHeight
  canvas.width = width * ratio
  canvas.height = height * ratio
  context.scale(ratio, ratio)

  const reach = Math.hypot(width, height)
  const piece = (px, py, vx, vy) => ({
    x: px,
    y: py,
    vx,
    vy,
    size: 8 + Math.random() * 10,
    color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    angle: Math.random() * Math.PI * 2,
    spin: (Math.random() - 0.5) * 0.4,
    flip: Math.random() * Math.PI * 2,
    round: Math.random() < 0.25,
  })

  // A burst from the check mark that reaches across the page.
  const pieces = Array.from({ length: 220 }, () => {
    const angle = Math.random() * Math.PI * 2
    const speed = reach * (0.012 + Math.random() * 0.03)
    return piece(x, y, Math.cos(angle) * speed, Math.sin(angle) * speed - reach * 0.008)
  })

  // Then a heavy rain falls from the top all at once, followed by a one-second trickle of single pieces.
  let rainLeft = 540
  const trickleStart = 1000
  const trickleEnd = 2000
  let nextTrickle = trickleStart
  const start = performance.now()
  let last = start

  function frame(now) {
    const step = Math.min((now - last) / 16.7, 3)
    last = now
    const elapsed = now - start
    if (rainLeft > 0 && elapsed > 200) {
      const count = Math.max(4, Math.round(rainLeft * 0.3))
      for (let index = 0; index < count && rainLeft > 0; index += 1, rainLeft -= 1) {
        const py = -20 - Math.random() * height * 0.35
        pieces.push(
          piece(Math.random() * width, py, (Math.random() - 0.5) * 2, 3 + Math.random() * 4),
        )
      }
    }
    while (elapsed >= nextTrickle && nextTrickle < trickleEnd) {
      pieces.push(
        piece(Math.random() * width, -20, (Math.random() - 0.5) * 2, 1 + Math.random() * 2),
      )
      nextTrickle += 40 + Math.random() * 60
    }

    context.clearRect(0, 0, width, height)
    // Fade out as a safety net so a slow device never leaves pieces on screen for long.
    context.globalAlpha = elapsed < 3000 ? 1 : Math.max(0, 1 - (elapsed - 3000) / 300)
    for (const p of pieces) {
      p.vx *= 0.985 ** step
      p.vy = p.vy * 0.985 ** step + 0.25 * step
      p.x += p.vx * step + Math.sin(p.flip) * 0.6
      p.y += p.vy * step
      p.angle += p.spin * step
      p.flip += 0.12 * step
      context.save()
      context.translate(p.x, p.y)
      context.rotate(p.angle)
      context.scale(1, Math.abs(Math.cos(p.flip)) * 0.8 + 0.2)
      context.fillStyle = p.color
      if (p.round) {
        context.beginPath()
        context.arc(0, 0, p.size / 2.4, 0, Math.PI * 2)
        context.fill()
      } else {
        context.fillRect(-p.size / 2, -p.size / 3.5, p.size, p.size / 1.75)
      }
      context.restore()
    }

    const visible = pieces.some((p) => p.y < height + 40)
    const spawning = rainLeft > 0 || nextTrickle < trickleEnd
    if ((visible || spawning) && elapsed < 3300) requestAnimationFrame(frame)
    else canvas.remove()
  }
  requestAnimationFrame(frame)
}

// Agents report finished steps through mark-done.mjs, so the page checks progress regularly.
async function refreshProgress() {
  try {
    const response = await effects.request("/api/progress")
    if (response.ok) applyProgress((await response.json()).done)
  } catch {
    // The server may be restarting; the next check retries.
  }
}

async function setDone(id, isDone) {
  const response = await effects.request("/api/progress", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ actionId: id, done: isDone }),
  })
  if (response.ok) applyProgress((await response.json()).done)
}

const CHECK_ICON =
  '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M8 16A8 8 0 1 1 8 0a8 8 0 0 1 0 16Zm3.78-9.72a.751.751 0 0 0-.018-1.042.751.751 0 0 0-1.042-.018L6.75 9.19 5.28 7.72a.751.751 0 0 0-1.042.018.751.751 0 0 0-.018 1.042l2 2a.75.75 0 0 0 1.06 0Z"/></svg>'

function renderTitle(item, state) {
  const heading = item.querySelector(".action__title")
  if (state === "current") {
    heading.textContent = item.dataset.title
    return
  }
  const expand = document.createElement("button")
  expand.type = "button"
  expand.className = "action__expand"
  expand.textContent = item.dataset.title
  expand.setAttribute("aria-expanded", "false")
  expand.addEventListener("click", () => {
    const expanded = item.dataset.expanded !== "true"
    item.dataset.expanded = String(expanded)
    expand.setAttribute("aria-expanded", String(expanded))
  })
  heading.replaceChildren(expand)
}

// The first step not marked done is the current one; it gets the primary button.
function updateSteps() {
  const current = actionIds.find((id) => !done.has(id))
  for (const item of actionList.children) {
    const { id, index } = item.dataset
    const state = done.has(id) ? "done" : id === current ? "current" : "upcoming"
    item.dataset.state = state
    if (state === "current") item.setAttribute("aria-current", "step")
    else item.removeAttribute("aria-current")

    const number = item.querySelector(".action__number")
    if (state === "done") number.innerHTML = CHECK_ICON
    else number.textContent = String(Number(index) + 1).padStart(2, "0")

    // Done and upcoming steps are collapsed; their title becomes a button that expands them.
    if (item.dataset.previousState !== state) {
      item.dataset.previousState = state
      delete item.dataset.expanded
      renderTitle(item, state)
    }

    for (const button of item.querySelectorAll(".split-button .button, [data-setup]")) {
      button.classList.toggle("button--primary", state === "current")
      button.classList.toggle("button--secondary", state !== "current")
    }

    const toggle = item.querySelector("[data-toggle-done]")
    toggle.hidden = state === "upcoming"
    toggle.textContent = state === "done" ? "Mark as not done" : "Mark as done"
  }
}
function setMessage(element, tone, text, link) {
  element.dataset.tone = tone
  element.replaceChildren(text)
  if (link) {
    const anchor = document.createElement("a")
    anchor.href = link.href
    anchor.target = "_blank"
    anchor.rel = "noopener noreferrer"
    anchor.textContent = link.label
    element.append(" ", anchor)
  }
}

function updateLaunchLabels() {
  const { button } = AGENTS[defaultAgent]
  for (const launch of document.querySelectorAll("[data-launch]")) launch.textContent = button
}

function chooseInitialAgent(agents) {
  const saved = effects.readAgent()
  defaultAgent =
    saved in AGENTS ? saved : (Object.keys(AGENTS).find((agent) => agents[agent]) ?? "copilot-app")
}

function setDefaultAgent(agent) {
  defaultAgent = agent
  effects.saveAgent(agent)
  updateLaunchLabels()
}

function closeMenu(toggle, menu, { restoreFocus = false } = {}) {
  if (menu.hidden) return
  menu.hidden = true
  toggle.setAttribute("aria-expanded", "false")
  if (restoreFocus) toggle.focus()
}

function openMenu(toggle, menu, focus = "current") {
  for (const open of document.querySelectorAll(".menu:not([hidden])")) {
    closeMenu(open.previousElementSibling, open)
  }
  menu.replaceChildren(
    ...Object.entries(AGENTS).map(([agent, { name }]) => {
      const item = document.createElement("li")
      item.role = "none"
      const option = document.createElement("button")
      option.type = "button"
      option.role = "menuitem"
      option.tabIndex = -1
      option.className = "menu__item"
      option.dataset.agent = agent
      const label = document.createElement("span")
      label.textContent = name
      option.append(label)
      if (detected[agent] === false) {
        const missing = document.createElement("span")
        missing.className = "menu__hint"
        missing.textContent = "Not found on this computer"
        option.append(missing)
      }
      item.append(option)
      return item
    }),
  )
  menu.hidden = false
  toggle.setAttribute("aria-expanded", "true")
  const items = [...menu.querySelectorAll('[role="menuitem"]')]
  const target =
    focus === "last"
      ? items.at(-1)
      : (items.find((item) => item.dataset.agent === defaultAgent) ?? items[0])
  target.focus()
}

function wireMenu(item, onChoose) {
  const toggle = item.querySelector("[data-menu-toggle]")
  const menu = item.querySelector(".menu")

  toggle.addEventListener("click", () =>
    menu.hidden ? openMenu(toggle, menu) : closeMenu(toggle, menu),
  )
  toggle.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      openMenu(toggle, menu, event.key === "ArrowUp" ? "last" : "current")
    }
  })
  menu.addEventListener("click", (event) => {
    const option = event.target.closest('[role="menuitem"]')
    if (!option) return
    closeMenu(toggle, menu, { restoreFocus: true })
    onChoose(option.dataset.agent)
  })
  menu.addEventListener("keydown", (event) => {
    const items = [...menu.querySelectorAll('[role="menuitem"]')]
    const index = items.indexOf(document.activeElement)
    const moves = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }
    if (event.key in moves) {
      event.preventDefault()
      items[moves[event.key]].focus()
    } else if (event.key === "Escape") {
      event.preventDefault()
      closeMenu(toggle, menu, { restoreFocus: true })
    } else if (event.key === "Tab") {
      closeMenu(toggle, menu)
    }
  })
  item.querySelector(".split-button").addEventListener("focusout", (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) closeMenu(toggle, menu)
  })
}

async function launch(action, agent, button, message) {
  button.disabled = true
  setMessage(message, "info", "Opening…")
  try {
    const response = await effects.request("/api/launch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionId: action.id, agent }),
    })
    const result = await response.json()
    if (response.ok) {
      setMessage(message, "success", AGENTS[agent].opened)
    } else {
      const fallback = result.fallbackUrl
        ? { href: result.fallbackUrl, label: "Open with the web launcher" }
        : null
      setMessage(message, "error", result.error ?? "That didn't open.", fallback)
    }
  } catch {
    setMessage(
      message,
      "error",
      "The Welcome server isn't responding. Check that npm start is still running.",
    )
  } finally {
    button.disabled = false
  }
}

async function copyPrompt(action, message) {
  try {
    await effects.writeClipboard(action.prompt)
    setMessage(message, "success", "Prompt copied. Paste it into any agent.")
  } catch {
    setMessage(message, "error", "Couldn't copy. Open Preview prompt and copy it there.")
  }
}

function renderActions(actions) {
  actionList.replaceChildren(
    ...actions.map((action, index) => {
      const item = template.content.firstElementChild.cloneNode(true)
      const message = item.querySelector(".action__message")
      const launchButton = item.querySelector("[data-launch]")
      item.dataset.id = action.id
      item.dataset.index = index
      item.dataset.title = action.title
      item.querySelector(".action__description").textContent = action.description
      item.querySelector("pre").textContent = action.prompt
      if (action.form) {
        // This step collects answers first; its prompt stays available from the dialog.
        item.querySelector(".split-button").remove()
        item.querySelector("[data-copy]").remove()
        item.querySelector(".action__prompt").remove()
        const setup = item.querySelector("[data-setup]")
        setup.hidden = false
        setup.addEventListener("click", () => openSetup(action))
        item
          .querySelector("[data-toggle-done]")
          .addEventListener("click", () => setDone(action.id, !done.has(action.id)))
        return item
      }
      item.querySelector("[data-setup]").remove()
      launchButton.addEventListener("click", () =>
        launch(action, defaultAgent, launchButton, message),
      )
      wireMenu(item, (agent) => {
        setDefaultAgent(agent)
        launch(action, agent, launchButton, message)
      })
      item.querySelector("[data-copy]").addEventListener("click", () => copyPrompt(action, message))
      item
        .querySelector("[data-toggle-done]")
        .addEventListener("click", () => setDone(action.id, !done.has(action.id)))
      return item
    }),
  )
  actionIds = actions.map(({ id }) => id)
  updateSteps()
  updateLaunchLabels()
}

const setupDialog = document.querySelector("dialog.setup")
const setupForm = setupDialog.querySelector('[data-view="form"]')
const progressView = setupDialog.querySelector('[data-view="progress"]')
const MAX_SCREENSHOTS = 5
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024
const PROTOTYPE_OPENED = {
  "copilot-app":
    "The Copilot app has a short prompt that adds your prototype folder and starts a session there. Review it, then send it.",
  vscode: "VS Code is opening your prototype with the prompt in Copilot Chat.",
  "copilot-cli": "A terminal is opening in your prototype with Copilot CLI and the prompt.",
}
const STEP_STATES = {
  pending: "Waiting",
  running: "Running…",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
}
// Server error fields name request properties; these are the form controls they belong to.
const ERROR_FIELDS = {
  "page.url": "page-url",
  "page.description": "page-description",
  "page.screenshots": "page-screenshots",
  "page.reuse": "page-reuse",
}
let setupStarters = []
let setupAction = null
let setupJob = null
let pollTimer = null
let destinationEdited = false

function slug(name) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "my-prototype"
  )
}

function renderStarters() {
  const container = setupForm.querySelector("[data-starters]")
  if (container.childElementCount) return
  container.replaceChildren(
    ...setupStarters.map((starter, index) => {
      const label = document.createElement("label")
      label.className = "choice"
      const input = document.createElement("input")
      input.type = "radio"
      input.name = "starter"
      input.value = starter.id
      input.checked =
        starter.id === "minimal" ||
        (index === 0 && !setupStarters.some(({ id }) => id === "minimal"))
      const name = document.createElement("span")
      name.className = "choice__name"
      name.textContent = starter.name
      const description = document.createElement("span")
      description.className = "choice__description"
      description.textContent = starter.description
      label.append(input, name, description)
      return label
    }),
  )
}

function showSetupError(view, text, field) {
  const error = view.querySelector(".setup__error")
  error.hidden = !text
  error.textContent = text ?? ""
  for (const invalid of view.querySelectorAll("[aria-invalid]"))
    invalid.removeAttribute("aria-invalid")
  const name = ERROR_FIELDS[field] ?? field?.replace(/^intake\./, "")
  const control = name && view.querySelector(`[name="${CSS.escape(name)}"]`)
  if (control) {
    const section = control.closest("details")
    if (section) section.open = true
    control.setAttribute("aria-invalid", "true")
    control.focus()
  } else if (text) {
    error.scrollIntoView({ block: "nearest" })
  }
}

function showView(view) {
  setupForm.hidden = view !== setupForm
  progressView.hidden = view !== progressView
}

async function openSetup(action) {
  setupAction = action
  renderStarters()
  const name = setupForm.elements.name
  if (!destinationEdited) setupForm.elements.destination.value = `~/Prototypes/${slug(name.value)}`
  try {
    const response = await effects.request("/api/prototype")
    setupJob = (await response.json()).job
  } catch {
    setupJob = null
  }
  if (setupJob) {
    showView(progressView)
    renderJob()
  } else {
    showView(setupForm)
  }
  setupDialog.showModal()
  // Focus the title rather than the first control so opening shows no focus ring.
  setupDialog.querySelector(".setup__view:not([hidden]) .setup__title").focus()
  if (setupJob?.status === "running") pollJob()
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ type: file.type, data: reader.result.split(",")[1] })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

async function collectSetup() {
  const form = setupForm.elements
  const files = [...form["page-screenshots"].files]
  if (files.length > MAX_SCREENSHOTS) {
    throw { message: `Add at most ${MAX_SCREENSHOTS} screenshots.`, field: "page-screenshots" }
  }
  if (files.some(({ size }) => size > MAX_SCREENSHOT_BYTES)) {
    throw { message: "Each screenshot must be 5 MB or smaller.", field: "page-screenshots" }
  }
  return {
    starter: form.starter.value,
    name: form.name.value,
    destination: form.destination.value,
    installPackages: form.installPackages.checked,
    intake: {
      "design-system-docs": form["design-system-docs"].value,
      "design-system-package": form["design-system-package"].value,
      "design-system-repository": form["design-system-repository"].value,
      mcp: form.mcp.value,
      product: form.product.value,
    },
    page: {
      url: form["page-url"].value,
      description: form["page-description"].value,
      reuse: form["page-reuse"].value,
      screenshots: await Promise.all(files.map(readImage)),
    },
  }
}

async function submitSetup(event) {
  event.preventDefault()
  const submit = setupForm.querySelector('[type="submit"]')
  submit.disabled = true
  try {
    const body = await collectSetup()
    const response = await effects.request("/api/prototype", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    if (!response.ok) {
      showSetupError(setupForm, result.error ?? "That didn't work.", result.field)
      return
    }
    showSetupError(setupForm, null)
    setupJob = result.job
    showView(progressView)
    renderJob()
    progressView.querySelector("#progress-title").focus()
    pollJob()
  } catch (error) {
    showSetupError(
      setupForm,
      error.message ??
        "The Welcome server isn't responding. Check that `npm start` is still running.",
      error.field,
    )
  } finally {
    submit.disabled = false
  }
}

function renderJob() {
  const job = setupJob
  progressView.querySelector("[data-steps]").replaceChildren(
    ...job.steps.map((step) => {
      const item = document.createElement("li")
      item.className = "steps__item"
      item.dataset.state = step.state
      const label = document.createElement("span")
      label.className = "steps__label"
      label.textContent = step.label
      const state = document.createElement("span")
      state.className = "steps__state"
      if (step.state === "done") state.innerHTML = CHECK_ICON
      state.append(STEP_STATES[step.state] ?? step.state)
      item.append(label, state)
      if (step.detail) {
        const detail = document.createElement("pre")
        detail.className = "steps__detail"
        detail.textContent = step.detail
        item.append(detail)
      }
      return item
    }),
  )
  const finished = job.status === "finished"
  progressView.querySelector("#progress-title").textContent = finished
    ? "Your prototype is ready"
    : job.status === "failed"
      ? "Setup stopped"
      : "Setting up your prototype"
  showSetupError(
    progressView,
    job.status === "failed"
      ? (job.error ??
          "Setup stopped. Check the failed step, change the form if needed, and try again.")
      : null,
  )
  progressView.querySelector("[data-handoff]").hidden = !finished
  progressView.querySelector("[data-launch-actions]").hidden = !finished
  progressView.querySelector("[data-close-footer]").hidden = finished
  progressView.querySelector("[data-destination]").textContent = job.destination
  progressView.querySelector("[data-restart]").hidden = job.status !== "failed"
  updateSetupButton()
}

// After a setup, step 1's button reopens its result so the agent handoff stays reachable.
function updateSetupButton() {
  const button = document.querySelector("[data-setup]")
  if (button) button.textContent = setupJob ? "Open prototype setup" : "Create prototype"
}

function pollJob() {
  clearTimeout(pollTimer)
  pollTimer = setTimeout(async () => {
    try {
      const response = await effects.request("/api/prototype")
      setupJob = (await response.json()).job
      renderJob()
      if (setupJob.status === "running") return pollJob()
      if (setupJob.status === "finished") await refreshProgress()
    } catch {
      if (setupDialog.open) pollJob()
    }
  }, 800)
}

async function launchPrototype(agent, button, message) {
  button.disabled = true
  setMessage(message, "info", "Opening…")
  try {
    const response = await effects.request("/api/prototype/launch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent }),
    })
    const result = await response.json()
    if (response.ok) setMessage(message, "success", PROTOTYPE_OPENED[agent])
    else {
      const fallback = result.fallbackUrl
        ? { href: result.fallbackUrl, label: "Open with the web launcher" }
        : null
      setMessage(message, "error", result.error ?? "That didn't open.", fallback)
    }
  } catch {
    setMessage(
      message,
      "error",
      "The Welcome server isn't responding. Check that `npm start` is still running.",
    )
  } finally {
    button.disabled = false
  }
}

async function copyText(text, message, success) {
  try {
    await effects.writeClipboard(text)
    if (success) setMessage(message, "success", success)
    else message.replaceChildren()
  } catch {
    setMessage(message, "error", "Couldn't copy automatically. Your browser blocked the clipboard.")
  }
}

function wireSetup() {
  const form = setupForm.elements
  form.name.addEventListener("input", () => {
    if (!destinationEdited) form.destination.value = `~/Prototypes/${slug(form.name.value)}`
  })
  form.destination.addEventListener("input", () => (destinationEdited = true))
  setupForm.addEventListener("submit", submitSetup)
  for (const close of setupDialog.querySelectorAll("[data-close]")) {
    close.addEventListener("click", () => setupDialog.close())
  }
  setupDialog.addEventListener("close", () => clearTimeout(pollTimer))
  setupForm
    .querySelector("[data-guided]")
    .addEventListener("click", (event) =>
      copyText(
        setupAction.prompt,
        setupForm.querySelector(".setup__message"),
        "Step-by-step prompt copied. Paste it into an agent session in your Replica checkout.",
      ).then(() => event.target.blur?.()),
    )
  progressView.querySelector("[data-restart]").addEventListener("click", () => {
    showView(setupForm)
    setupForm.elements.name.focus()
  })

  const handoff = progressView.querySelector("[data-launch-actions]")
  const message = progressView.querySelector("[data-launch-message]")
  const launchButton = handoff.querySelector("[data-launch]")
  launchButton.addEventListener("click", () => launchPrototype(defaultAgent, launchButton, message))
  progressView
    .querySelector("[data-handoff-launch]")
    .addEventListener("click", () => launchButton.click())
  wireMenu(handoff, (agent) => {
    setDefaultAgent(agent)
    launchPrototype(agent, launchButton, message)
  })
  handoff
    .querySelector("[data-copy-kickoff]")
    .addEventListener("click", () => copyText(setupJob.kickoff, message))
}

export async function startWelcome(browser = browserEffects) {
  effects = browser
  wireSetup()

  document.addEventListener("click", (event) => {
    for (const menu of document.querySelectorAll(".menu:not([hidden])")) {
      if (!menu.parentElement.contains(event.target)) closeMenu(menu.previousElementSibling, menu)
    }
  })

  try {
    const response = await effects.request("/api/state")
    if (!response.ok) throw new Error(`The server answered ${response.status}.`)
    const { actions, agents, starters } = await response.json()
    detected = agents
    setupStarters = starters
    chooseInitialAgent(agents)
    renderActions(actions)
    setupJob = await effects
      .request("/api/prototype")
      .then((response) => response.json())
      .then(({ job }) => job)
      .catch(() => null)
    updateSetupButton()
    await refreshProgress()
    setInterval(() => {
      if (document.visibilityState === "visible") refreshProgress()
    }, 4000)
  } catch (error) {
    loadError.hidden = false
    loadError.textContent = `Couldn't load the getting-started options. ${error.message}`
  }
}
