import path from "node:path"

/**
 * The getting-started actions, each with a kickoff prompt grounded in this checkout's guides.
 * Prompts name absolute paths so an agent can act without inheriting a workspace.
 */
export function createActions(repoRoot) {
  const at = (...segments) => path.join(repoRoot, ...segments)

  return [
    {
      id: "create-prototype",
      title: "Create a prototype",
      description:
        "Copy a starter into a new local repository and preview it next to your Copilot chat. No Hub needed.",
      prompt: `I'm new to Replica and want to create my own design prototype app. Help me set it up step by step.

My Replica checkout is at: ${repoRoot}
Follow ${at("docs", "prototype-repository-setup.md")}. It owns starter selection, creation, and the fresh-session handoff. Read ${at("docs", "local-prototyping.md")} for what to expect afterward.

On native Windows, check that Git Bash is available. Show me the starters and ask which one I want. Suggest a new folder under my home directory, outside the Replica checkout. Ask before you install anything.

Don't create a GitHub repository, push, or connect Hub unless I ask. Stop when the starter exists and I have the kickoff prompt for its fresh session, then summarize what's verified and what's next.`,
    },
    {
      id: "launch-hub",
      title: "Run Hub locally",
      description:
        "Try Hub's previews and reviews on this computer, with a local database and local sign‑in.",
      prompt: `Help me run Replica Hub locally so I can try it. Go one step at a time.

My Replica checkout is at: ${repoRoot}
Read ${at("hub", "AGENTS.md")}, then follow ${at("hub", "docs", "development.md")}, sections "Local Node.js" and "Start with the real API", using local developer sign-in (npm run dev:api).

Ask before you install anything or change a runtime. Never overwrite an existing .env or print its secrets. If my organization needs an npm proxy, ask me for it and pass it with --registry. Don't commit anything or change shared configuration.

Finish with what's running, the URL to open, and how to stop each process.`,
    },
    {
      id: "deploy-hub",
      title: "Deploy Hub to Azure",
      description:
        "A guided wizard installs Hub in your Azure subscription. You pay for its resources.",
      prompt: `Help me deploy my own Replica Hub to Azure with Replica's guided install wizard. I'm doing this for the first time, so explain each decision before I make it.

My Replica checkout is at: ${repoRoot}
Follow ${at("infrastructure", "README.md")}, especially "Guided installation", "What is created", "Post-setup configuration", and "GitHub App". Skim ${at("hub", "docs", "deployment.md")}. Replica doesn't provide managed hosting. This installation runs in my subscription and I pay for its resources.

Check prerequisites and ask before you install anything. I'll run az login and npm run setup:server myself, because the wizard is interactive. Stay with me while I answer its prompts, and help me read plans, errors, and recovery steps.

Never approve Terraform plans, Azure changes, or deletions for me, and never ask me to paste secrets into this chat. Finish with what was created, its URL, and what's left to configure.`,
    },
  ]
}
