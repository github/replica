import path from "node:path"

/**
 * The getting-started actions, each with a kickoff prompt grounded in this checkout's guides.
 * Prompts name the checkout's absolute path so an agent can act without inheriting a workspace.
 * `baseBranch` is the branch checked out when Welcome started, or null when there isn't one.
 */
export function createActions({ repoRoot, baseBranch }) {
  const parent = path.dirname(repoRoot)
  const base = baseBranch ? `\`${baseBranch}\`` : null
  const safety =
    "Never stash, reset, discard, or commit my existing changes, and don't switch the branch of my current checkout."
  const syncBase = `in ${repoRoot}, run \`git status\` and fetch the upstream of ${base}, if it has one. If the local branch is only behind its upstream, base new work on the upstream so it has the latest changes. If it has unpushed commits, base new work on the local branch and tell me.`
  const markDone = (id) =>
    `When everything above is finished, run \`node "${path.join(repoRoot, "welcome", "mark-done.mjs")}" ${id}\` so my Replica Welcome page shows this step as done. Don't run it if the work is blocked or I stopped early.`
  const noBase = `${repoRoot} isn't on a named branch, so use it as it is and tell me which commit it's on.`

  return [
    {
      id: "create-prototype",
      title: "Create your design prototype app",
      description:
        "Copy a starter into a new local repository, run it, and preview it beside your Copilot conversation. No Hub needed.",
      prompt: `I'm new to Replica and want to create my own design prototype app. Help me set it up step by step.

My Replica checkout is at: ${repoRoot}

Work only with that absolute path. If this session is open in a different folder or project, don't change anything there. If ${repoRoot} doesn't exist, stop and tell me.

First, make sure the starter comes from the latest ${base ?? "checkout"}. ${safety}
${
  base
    ? `- I${syncBase.slice(1)}
- If my checkout is on ${base} with no uncommitted changes, fast-forward it with \`git pull --ff-only\` and use it.
- Otherwise, make a temporary copy to read from: \`git worktree add --detach ${path.join(parent, "replica-starter-source")} <base>\`. If that path exists, pick another name. After the starter is created, remove it with \`git worktree remove\`; nothing is saved there.`
    : `- ${noBase}`
}

In the checkout you chose, read \`docs/prototype-repository-setup.md\` and follow it. It owns starter selection, creation, and the fresh-session handoff. Also read \`docs/local-prototyping.md\` for what I should expect afterward.

1. Check prerequisites: Git, Bash (Git Bash on native Windows), Node.js, and npm. Report anything missing with how to install it, and ask before installing anything.
2. List the starters with \`bash scripts/create-prototype-repo.sh --list\`, run from that checkout. Show me each name and description, then ask which one I want.
3. Ask what to call the prototype and where to create it. Suggest a new folder under my home directory, outside the Replica checkout. It must not already exist.
4. Create it with \`bash scripts/create-prototype-repo.sh --starter <id> "<destination>"\`. This makes an independent Git repository with one local commit, no remote, and nothing published.
5. Help me open the new folder in the GitHub Copilot app and start a fresh session there, since only that session discovers the copied skills. If you have tools to add a local folder and start a session, offer to use them. Otherwise, give me the exact clicks and tell me to check that the new session shows the folder's name before I paste anything. Before I accept the folder's Copilot app configuration, summarize what its startup will install.
6. Give me the paste-ready "Prompt 1: Continue prototype repository setup" kickoff the guide describes, so the new session can verify the local preview. It must start with a check that the session is in the new folder, link to the guide at the commit the starter came from, and not carry over any approval to install, commit, push, or publish.

Don't create a GitHub repository, push, or connect Hub unless I ask. Stop when the starter exists and I have the kickoff prompt, then summarize what's verified and what's next.

${markDone("create-prototype")}`,
    },
    {
      id: "launch-hub",
      title: "Run Hub locally",
      description:
        "Try Hub's previews and reviews on this computer, with a local database and local sign‑in.",
      prompt: `Help me run Replica Hub locally so I can try it out. Work through it with me one step at a time.

My Replica checkout is at: ${repoRoot}

First, set up a separate checkout for running Hub, so my current branch stays untouched. ${safety}
${
  base
    ? `- I${syncBase.slice(1)}
- Create a worktree on a new branch from that base: \`git worktree add -b hub-local ${path.join(parent, "replica-hub-local")} <base>\`. If that path or branch already exists, show me what's there and ask whether to reuse it. Never overwrite it.`
    : `- ${noBase}`
}
- If ${path.join(repoRoot, "hub")} already has a \`.env\`, \`.local/\`, or \`storage/\`, tell me before continuing: a new checkout starts with its own fresh local data.
- Use the chosen checkout's \`hub\` folder for every step below. Its \`hub/.local/\` and \`hub/storage/\` will hold my local prototypes and data, so never remove that checkout without asking me.

Read \`hub/AGENTS.md\` and \`hub/docs/development.md\` first, and follow the "Local Node.js" and "Start with the real API" sections. Use local developer sign-in (\`npm run dev:api\`), not GitHub or Entra.

1. Check prerequisites: a Node.js version that satisfies \`engines.node\` in \`hub/package.json\`, npm, and a running Docker engine with Docker Compose for PostgreSQL. Report anything missing with how to fix it, and ask before installing or changing runtimes.
2. From the hub folder, start only the database: \`docker compose -f .devcontainer/compose.yaml up -d db\`.
3. Create \`.env\` from \`.env.example\` only if it doesn't exist yet. Never overwrite an existing \`.env\` or print its secrets.
4. Install dependencies with \`npm ci --engine-strict\` and \`npm ci --prefix ../packages/learning --engine-strict\`. If my organization requires an npm proxy or registry, ask me for it and pass it with \`--registry\` instead of changing my global npm configuration.
5. Run \`npm run setup\` to migrate the database.
6. Start \`npm run dev:api\` and \`npm run dev\` in two separate terminals, and keep both running.
7. Open http://127.0.0.1:5173 (use exactly 127.0.0.1, not localhost) and choose "Sign in as local developer". Confirm http://127.0.0.1:5173/api/health responds.
8. Offer to add sample data with \`NODE_ENV=development npm run db:seed:index\` after I've signed in once.

Local Builds need a Linux host with Docker, so don't expect them on macOS or in the devcontainer. Don't commit anything or change shared configuration. Finish with what's running, the checkout and URL, and how to stop each process.

${markDone("launch-hub")}`,
    },
    {
      id: "deploy-hub",
      title: "Deploy Hub to Azure",
      description:
        "A guided wizard installs Hub in your Azure subscription. You pay for its resources.",
      prompt: `Help me deploy my own Replica Hub to Azure with Replica's guided install wizard. I'm doing this for the first time, so explain each decision before I make it.

My Replica checkout is at: ${repoRoot}

First, choose a checkout that can last as long as the installation. The wizard saves its configuration, drafts, and Terraform working files under \`infrastructure/.local/\` in the checkout it runs from, and later updates and recovery need them. ${safety}
- If ${path.join(repoRoot, "infrastructure", ".local")} already contains configurations, keep using my current checkout so Update and Resume can find them. Never move or delete those files. If the checkout is behind, tell me and ask how to proceed.
${
  base
    ? `- Otherwise, ${syncBase} Then create a dedicated worktree on a new branch from that base: \`git worktree add -b hub-deploy ${path.join(parent, "replica-hub-deploy")} <base>\`. If that path or branch already exists, show me what's there and ask whether to reuse it. Never overwrite it.
- Remind me to keep that worktree, and a private backup of its \`infrastructure/.local/\`, for as long as the installation exists.`
    : `- Otherwise, ${noBase}`
}

In the checkout you chose, read \`infrastructure/README.md\` first, especially "Guided installation", "What is created", "Post-setup configuration", and "GitHub App". Also skim \`hub/docs/deployment.md\`. Replica doesn't provide managed hosting; this installation runs in my subscription and I pay for its resources.

1. Check prerequisites and report anything missing with how to fix it: macOS or Linux, a Node.js version that satisfies \`engines.node\` in \`infrastructure/package.json\`, Terraform >= 1.13.0 and < 2.0.0, Azure CLI, and a running Docker engine with Buildx. Ask before installing anything.
2. I'll sign in to Azure myself with \`az login\` in a separate terminal. Don't automate sign-in or handle my credentials.
3. Install the wizard's dependencies from the checkout root with \`npm ci --prefix infrastructure --ignore-scripts --engine-strict\`. If my organization requires an npm proxy, ask me for it and add \`--registry=<proxy>\`.
4. Summarize what the installation creates, the decisions the wizard will ask for (tenant, subscription, region, installation name, owner, container npm proxy), and what I should prepare, such as a GitHub App.
5. The wizard is an interactive, full-screen terminal app, so I'll run \`npm run setup:server\` myself from the checkout root. Stay with me while I answer its prompts, and help me read plans, errors, and recovery steps.
6. After it finishes, help me verify Hub's URL and walk me through post-setup configuration and the GitHub App.

Never approve Terraform plans, Azure changes, or deletions on my behalf, and never ask me to paste secrets into this chat. Finish with what was created, its URL, the checkout that holds its configuration, and what's left to configure.

${markDone("deploy-hub")}`,
    },
  ]
}
