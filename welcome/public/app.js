const STORAGE_KEY = "replica-welcome-agent"
const AGENTS = {
  "copilot-app": {
    name: "Copilot app",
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
  other: {
    copies: true,
  },
}

const OTHER_HINT = "Copies the prompt so you can paste it into any agent."

const actionList = document.querySelector(".actions")
const loadError = document.querySelector(".load-error")
const template = document.querySelector("#action-template")
const hint = document.querySelector("#agent-hint")
const radios = [...document.querySelectorAll('input[name="agent"]')]
let detected = {}

function selectedAgent() {
  return radios.find((radio) => radio.checked)?.value ?? "copilot-app"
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

function updateSelection() {
  const agent = selectedAgent()
  const { button, copies, name } = AGENTS[agent]
  for (const item of actionList.children) {
    const launchButton = item.querySelector("[data-launch]")
    launchButton.textContent = button ?? ""
    launchButton.hidden = Boolean(copies)
    // Only the first card's main action is primary, so the page has one clear starting point.
    const isFirst = item === actionList.firstElementChild
    launchButton.classList.toggle("button--primary", isFirst)
    launchButton.classList.toggle("button--secondary", !isFirst)
    const copyButton = item.querySelector("[data-copy]")
    copyButton.classList.toggle("button--primary", isFirst && Boolean(copies))
    copyButton.classList.toggle("button--secondary", !(isFirst && copies))
  }
  if (copies) hint.textContent = OTHER_HINT
  else if (detected[agent] === false)
    hint.textContent = `Welcome couldn't find ${name} on this computer. Use Copy to paste the prompt into another agent.`
  else hint.textContent = ""
}

function showDetection(agents) {
  detected = agents
  for (const [agent, found] of Object.entries(agents)) {
    const status = document.querySelector(`[data-agent-status="${agent}"]`)
    if (!status || found === null) continue
    status.textContent = found ? "(found)" : "(not found)"
  }
}

function chooseInitialAgent(agents) {
  const saved = localStorage.getItem(STORAGE_KEY)
  const initial =
    saved in AGENTS ? saved : (Object.keys(AGENTS).find((agent) => agents[agent]) ?? "copilot-app")
  radios.find((radio) => radio.value === initial).checked = true
}

async function launch(action, button, message) {
  const agent = selectedAgent()
  button.disabled = true
  setMessage(message, "info", "Opening…")
  try {
    const response = await fetch("/api/launch", {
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

function showCopied(button, copied) {
  button.querySelector('[data-icon="copy"]').hidden = copied
  button.querySelector('[data-icon="check"]').hidden = !copied
}

async function copyPrompt(action, button, message) {
  try {
    await navigator.clipboard.writeText(action.prompt)
    setMessage(message, "success", "Prompt copied. Paste it into any agent.")
    showCopied(button, true)
    setTimeout(() => showCopied(button, false), 2000)
  } catch {
    setMessage(message, "error", "Couldn't copy. Open the prompt below and copy it there.")
  }
}

// Keeps the last two words together so a line never ends with one word alone.
function withoutOrphan(text) {
  return text.replace(/ (\S+)$/, "\u00a0$1")
}

function renderActions(actions) {
  actionList.replaceChildren(
    ...actions.map((action, index) => {
      const item = template.content.firstElementChild.cloneNode(true)
      const message = item.querySelector(".action__message")
      const launchButton = item.querySelector("[data-launch]")
      item.querySelector(".action__number").textContent = String(index + 1).padStart(2, "0")
      item.querySelector(".action__title").textContent = withoutOrphan(action.title)
      item.querySelector(".action__description").textContent = withoutOrphan(action.description)
      if (action.needs) {
        const needs = item.querySelector(".action__needs")
        needs.textContent = withoutOrphan(action.needs)
        needs.hidden = false
      }
      item.querySelector("pre").textContent = action.prompt
      launchButton.addEventListener("click", () => launch(action, launchButton, message))
      const copyButton = item.querySelector("[data-copy]")
      copyButton.addEventListener("click", () => copyPrompt(action, copyButton, message))
      return item
    }),
  )
  updateSelection()
}

for (const radio of radios) {
  radio.addEventListener("change", () => {
    localStorage.setItem(STORAGE_KEY, radio.value)
    updateSelection()
  })
}

try {
  const response = await fetch("/api/state")
  if (!response.ok) throw new Error(`The server answered ${response.status}.`)
  const { actions, agents } = await response.json()
  chooseInitialAgent(agents)
  showDetection(agents)
  renderActions(actions)
} catch (error) {
  loadError.hidden = false
  loadError.textContent = `Couldn't load the getting-started options. ${error.message}`
}
