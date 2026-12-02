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
      title: "Create your design prototype app",
      description:
        "Copy a starter into a new local repository, run it, and preview it beside your Copilot conversation. No Hub needed.",
      prompt: `I'm new to Replica and want to create my own design prototype app. Help me set it up step by step.

My Replica checkout is at: ${repoRoot}

Read ${at("docs", "prototype-repository-setup.md")} first and follow it. It owns starter selection, creation, and the fresh-session handoff. Also read ${at("docs", "local-prototyping.md")} for what I should expect afterward.

1. Check prerequisites: Git, Bash (Git Bash on native Windows), Node.js, and npm. Report anything missing with how to install it, and ask before installing anything.
2. List the starters with \`bash scripts/create-prototype-repo.sh --list\`, run from the checkout above. Show me each name and description, then ask which one I want.
3. Ask what to call the prototype and where to create it. Suggest a new folder under my home directory, outside the Replica checkout. It must not already exist.
4. Create it with \`bash scripts/create-prototype-repo.sh --starter <id> "<destination>"\`. This makes an independent Git repository with one local commit, no remote, and nothing published.
5. Explain how to open the new folder in the GitHub Copilot app and start a fresh session there, since that session discovers the copied skills. Before I accept the folder's Copilot app configuration, summarize what its startup will install.
6. Give me the paste-ready "Prompt 1: Continue prototype repository setup" kickoff the guide describes, so the new session can verify the local preview.

Don't create a GitHub repository, push, or connect Hub unless I ask. Stop when the starter exists and I have the kickoff prompt, then summarize what's verified and what's next.`,
    },
    {
      id: "launch-hub",
      title: "Launch Replica Hub locally",
      description:
        "Run Hub's API and frontend on this computer with a local database and local developer sign-in, ready to explore.",
      prompt: `Help me run Replica Hub locally so I can try it out. Work through it with me one step at a time.

My Replica checkout is at: ${repoRoot}
Hub lives in: ${at("hub")}

Read ${at("hub", "AGENTS.md")} and ${at("hub", "docs", "development.md")} first, and follow the "Local Node.js" and "Start with the real API" sections. Use local developer sign-in (\`npm run dev:api\`), not GitHub or Entra.

1. Check prerequisites: a Node.js version that satisfies \`engines.node\` in ${at("hub", "package.json")}, npm, and a running Docker engine with Docker Compose for PostgreSQL. Report anything missing with how to fix it, and ask before installing or changing runtimes.
2. From the hub folder, start only the database: \`docker compose -f .devcontainer/compose.yaml up -d db\`.
3. Create \`.env\` from \`.env.example\` only if it doesn't exist yet. Never overwrite an existing \`.env\` or print its secrets.
4. Install dependencies with \`npm ci --engine-strict\` and \`npm ci --prefix ../packages/learning --engine-strict\`. If my organization requires an npm proxy or registry, ask me for it and pass it with \`--registry\` instead of changing my global npm configuration.
5. Run \`npm run setup\` to migrate the database.
6. Start \`npm run dev:api\` and \`npm run dev\` in two separate terminals, and keep both running.
7. Open http://127.0.0.1:5173 (use exactly 127.0.0.1, not localhost) and choose "Sign in as local developer". Confirm http://127.0.0.1:5173/api/health responds.
8. Offer to add sample data with \`NODE_ENV=development npm run db:seed:index\` after I've signed in once.

Local Builds need a Linux host with Docker, so don't expect them on macOS or in the devcontainer. Don't commit anything or change shared configuration. Finish with what's running, the URL, and how to stop each process.`,
    },
    {
      id: "deploy-hub",
      title: "Deploy your own hub to the cloud",
      description:
        "Use the guided install wizard to create a Replica Hub installation in your Azure subscription.",
      prompt: `Help me deploy my own Replica Hub to Azure with Replica's guided install wizard. I'm doing this for the first time, so explain each decision before I make it.

My Replica checkout is at: ${repoRoot}

Read ${at("infrastructure", "README.md")} first, especially "Guided installation", "What is created", "Post-setup configuration", and "GitHub App". Also skim ${at("hub", "docs", "deployment.md")}. Replica doesn't provide managed hosting; this installation runs in my subscription and I pay for its resources.

1. Check prerequisites and report anything missing with how to fix it: macOS or Linux, a Node.js version that satisfies \`engines.node\` in ${at("infrastructure", "package.json")}, Terraform >= 1.13.0 and < 2.0.0, Azure CLI, and a running Docker engine with Buildx. Ask before installing anything.
2. I'll sign in to Azure myself with \`az login\` in a separate terminal. Don't automate sign-in or handle my credentials.
3. Install the wizard's dependencies from the checkout root with \`npm ci --prefix infrastructure --ignore-scripts --engine-strict\`. If my organization requires an npm proxy, ask me for it and add \`--registry=<proxy>\`.
4. Summarize what the installation creates, the decisions the wizard will ask for (tenant, subscription, region, installation name, owner, container npm proxy), and what I should prepare, such as a GitHub App.
5. The wizard is an interactive, full-screen terminal app, so I'll run \`npm run setup:server\` myself from the checkout root. Stay with me while I answer its prompts, and help me read plans, errors, and recovery steps.
6. After it finishes, help me verify Hub's URL and walk me through post-setup configuration and the GitHub App.

Never approve Terraform plans, Azure changes, or deletions on my behalf, and never ask me to paste secrets into this chat. Finish with what was created, its URL, and what's left to configure.`,
    },
  ]
}
