type WelcomeAction = "create-prototype" | "launch-hub" | "deploy-hub"

export type WelcomeScenario = {
  load?: "pending" | "error"
  completed?: WelcomeAction[]
  job?: "running" | "stopped" | "ready" | "install-failed"
  launch?: "pending" | "error"
  clipboard?: "blocked"
  show?:
    | "form"
    | "design-system"
    | "first-page"
    | "invalid-reference"
    | "copy-guide"
    | "agent-menu"
    | "preview-prompt"
    | "launch-agent"
    | "copy-prompt"
    | "saved-setup"
    | "handoff-menu"
    | "launch-handoff"
    | "copy-handoff"
}
