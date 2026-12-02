const STORAGE_KEY = "replica-welcome-agent"
const AGENTS = {
  "copilot-app": {
    button: "Open in Copilot app",
    opened: "The GitHub Copilot app has the prompt ready. Review it there, then send it.",
  },
  vscode: {
    button: "Open in VS Code",
    opened: "VS Code is opening this checkout with the prompt in Copilot Chat.",
  },
  "copilot-cli": {
    button: "Open in Copilot CLI",
    opened: "A terminal is opening with Copilot CLI and the prompt.",
  },
}

const actionList = document.querySelector(".actions")
const loadError = document.querySelector(".load-error")
const template = document.querySelector("#action-template")
const radios = [...document.querySelectorAll('input[name="agent"]')]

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

function updateLaunchLabels() {
  const { button } = AGENTS[selectedAgent()]
  for (const launch of document.querySelectorAll("[data-launch]")) launch.textContent = button
}

function showDetection(agents) {
  for (const [agent, found] of Object.entries(agents)) {
    const status = document.querySelector(`[data-agent-status="${agent}"]`)
    if (!status || found === null) continue
    status.dataset.state = found ? "found" : "missing"
    const label = document.createElement("span")
    label.className = "visually-hidden"
    label.textContent = found ? "(found on this computer)" : "(not found on this computer)"
    status.replaceChildren(label)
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
      "The Welcome server isn't responding. Check that `npm start` is still running.",
    )
  } finally {
    button.disabled = false
  }
}

async function copyPrompt(action, message) {
  try {
    await navigator.clipboard.writeText(action.prompt)
    setMessage(message, "success", "Prompt copied. Paste it into any agent.")
  } catch {
    setMessage(
      message,
      "error",
      "Couldn't copy automatically. Open Preview prompt and copy it from there.",
    )
  }
}

function renderActions(actions) {
  actionList.replaceChildren(
    ...actions.map((action, index) => {
      const item = template.content.firstElementChild.cloneNode(true)
      const message = item.querySelector(".action__message")
      const launchButton = item.querySelector("[data-launch]")
      item.querySelector(".action__number").textContent = String(index + 1).padStart(2, "0")
      item.querySelector(".action__title").textContent = action.title
      item.querySelector(".action__description").textContent = action.description
      item.querySelector("pre").textContent = action.prompt
      launchButton.addEventListener("click", () => launch(action, launchButton, message))
      item.querySelector("[data-copy]").addEventListener("click", () => copyPrompt(action, message))
      return item
    }),
  )
  updateLaunchLabels()
}

for (const radio of radios) {
  radio.addEventListener("change", () => {
    localStorage.setItem(STORAGE_KEY, radio.value)
    updateLaunchLabels()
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
