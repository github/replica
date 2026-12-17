const actions = [
  {
    id: "create-prototype",
    title: "Create your design prototype app",
    description:
      "Answer a few questions about your design system and the page you want. Replica creates the app, installs your packages, and hands off to an agent that sets up context and builds the page.",
    form: true,
    prompt: "Storybook example: help me set up a design prototype step by step.",
  },
  {
    id: "launch-hub",
    title: "Run Hub locally",
    description:
      "Try Hub's previews and reviews on this computer, with a local database and local sign-in.",
    prompt:
      "Storybook example: help me run Replica Hub locally so I can try it out.\n\nUse a separate checkout and local developer sign-in.",
  },
  {
    id: "deploy-hub",
    title: "Deploy Hub to Azure",
    description:
      "A guided wizard installs Hub in your Azure subscription. You pay for its resources.",
    prompt: "Storybook example: walk me through configuring the Replica Hub deployment.",
  },
]
const starters = [
  {
    id: "minimal",
    name: "Minimal",
    description: "A small React app with TanStack Router and no component library.",
  },
  {
    id: "coreai",
    name: "CoreAI Sandbox",
    description: "A React Router app with CoreAI components and a Foundry-style shell.",
  },
]
const agents = { "copilot-app": true, vscode: true, "copilot-cli": false }
const invalidReference = "file:///settings"
const stepLabels = [
  "Create the prototype repository",
  "Save your setup answers",
  "Install the starter's dependencies",
  "Install your design-system packages",
]

function prototypeJob(
  example,
  destination = "/Users/octocat/Prototypes/settings-demo",
  install = false,
) {
  const states = {
    running: ["done", "done", "running", install ? "pending" : "skipped"],
    stopped: ["failed", "pending", "pending", "skipped"],
    ready: ["done", "done", "done", install ? "done" : "skipped"],
    "install-failed": ["done", "done", "failed", "skipped"],
  }[example]
  return {
    status: example === "running" ? "running" : example === "stopped" ? "failed" : "finished",
    destination,
    steps: stepLabels.map((label, index) => {
      const state = states[index]
      let detail
      if (state === "failed")
        detail =
          index === 0
            ? "Could not create the starter folder."
            : "The package registry did not respond."
      if (state === "skipped")
        detail =
          example === "install-failed"
            ? "Skipped because the starter's dependencies didn't install."
            : "No packages to install."
      return { label, state, detail }
    }),
    kickoff: "Storybook example: continue the setup and build the settings page.",
  }
}

function createStoryEffects(scenario) {
  let preferredAgent = null
  let job = scenario.job ? prototypeJob(scenario.job, undefined, scenario.job === "running") : null
  let pollsUntilReady = 0
  let install = false
  const done = Object.fromEntries(
    actions.map(({ id }) => [id, scenario.completed?.includes(id) ?? false]),
  )
  if (job?.status === "finished") done["create-prototype"] = true

  return {
    async request(path, { method = "GET", body } = {}) {
      switch (`${method} ${path}`) {
        case "GET /api/state":
          if (scenario.load === "pending") return new Promise(() => {})
          if (scenario.load === "error") return Response.json({}, { status: 503 })
          return Response.json({ actions, agents, starters })
        case "POST /api/progress": {
          const change = JSON.parse(body)
          done[change.actionId] = change.done
          return Response.json({ done })
        }
        case "GET /api/progress":
          return Response.json({ done })
        case "GET /api/prototype":
          if (pollsUntilReady > 0 && --pollsUntilReady === 0) {
            job = prototypeJob("ready", job.destination, install)
            done["create-prototype"] = true
          }
          return Response.json({ job })
        case "POST /api/prototype": {
          const setup = JSON.parse(body)
          if (setup.page.url === invalidReference)
            return Response.json(
              { error: "Use an HTTP or HTTPS address for the reference page.", field: "page.url" },
              { status: 400 },
            )
          install = setup.installPackages && Boolean(setup.intake["design-system-package"])
          job = prototypeJob("running", setup.destination.replace(/^~/, "/Users/octocat"), install)
          pollsUntilReady = 3
          return Response.json({ job }, { status: 202 })
        }
        case "POST /api/launch":
        case "POST /api/prototype/launch":
          if (scenario.launch === "pending") return new Promise(() => {})
          if (scenario.launch === "error")
            return Response.json(
              { error: "Couldn't open the agent.", fallbackUrl: "https://example.test/launcher" },
              { status: 422 },
            )
          return Response.json({ ok: true })
        default:
          throw new Error(`Unexpected Welcome story request: ${method} ${path}`)
      }
    },
    readAgent: () => preferredAgent,
    saveAgent: (agent) => (preferredAgent = agent),
    async writeClipboard() {
      if (scenario.clipboard === "blocked") throw new Error("Clipboard is blocked in this story.")
    },
  }
}

function setupOpened(dialog) {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (dialog.open) {
        observer.disconnect()
        resolve()
      }
    })
    observer.observe(dialog, { attributes: true, attributeFilter: ["open"] })
  })
}

async function showWelcomeStory(startWelcome, scenario) {
  await startWelcome(createStoryEffects(scenario))
  const current = document.querySelector('[aria-current="step"]')
  switch (scenario.show) {
    case undefined:
      return
    case "agent-menu":
      return current.querySelector("[data-menu-toggle]").click()
    case "preview-prompt":
      return current.querySelector(".action__prompt summary").click()
    case "launch-agent":
      return current.querySelector("[data-launch]").click()
    case "copy-prompt":
      return current.querySelector("[data-copy]").click()
  }

  const setup = document.querySelector("[data-setup]")
  const collapsed = setup.closest(".action").querySelector('.action__expand[aria-expanded="false"]')
  collapsed?.click()
  if (scenario.show === "saved-setup") return

  const dialog = document.querySelector("dialog.setup")
  const opened = setupOpened(dialog)
  setup.focus()
  setup.click()
  await opened

  const form = dialog.querySelector("form")
  switch (scenario.show) {
    case "design-system":
      form.elements["design-system-package"].closest("details").open = true
      form.elements["design-system-docs"].value = "https://example.test/design-system"
      form.elements["design-system-package"].value = "@example/components, @example/tokens"
      break
    case "first-page": {
      form.elements["page-description"].closest("details").open = true
      form.elements["page-description"].value =
        "Build a settings page where people can change email preferences."
      form.elements["page-url"].value = "example.test/settings"
      form.elements["page-reuse"].value = "https://github.com/octocat/example"
      const screenshot = new DataTransfer()
      screenshot.items.add(
        new File(
          [
            Uint8Array.from(
              atob(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2sAAAAASUVORK5CYII=",
              ),
              (char) => char.charCodeAt(0),
            ),
          ],
          "settings.png",
          { type: "image/png" },
        ),
      )
      form.elements["page-screenshots"].files = screenshot.files
      break
    }
    case "invalid-reference":
      form.elements["page-url"].value = invalidReference
      form.requestSubmit()
      break
    case "copy-guide":
      form.querySelector("[data-guided]").click()
      break
    case "handoff-menu":
      dialog.querySelector("[data-menu-toggle]").click()
      break
    case "launch-handoff":
      dialog.querySelector("[data-launch]").click()
      break
    case "copy-handoff":
      dialog.querySelector("[data-copy-kickoff]").click()
      break
  }
}
