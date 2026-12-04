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
  const noBase = `${repoRoot} isn't on a named branch, so use it as it is and tell me which commit it's on.`

  return [
    {
      id: "create-prototype",
      title: "Create a prototype",
      description:
        "Share your design system and a few screenshots. Copilot builds a working prototype from them. No Hub needed.",
      needs:
        "Have ready: design system docs (a link, files or package) and 1–5 screenshots. Optional: a GitHub repository with code or components to reuse.",
      prompt: `Build me a working design prototype with Replica. Keep it quick: ask me for everything in one message, then build it without further questions.

My Replica checkout is at: ${repoRoot}

Ask me once, in a single plain chat message rather than a form, so I can attach images:
1. My design system documentation: a link, local files or a folder, or an npm package name. "None" is fine; then use the starter's built-in components.
2. One to five screenshots of the app or screen I want to prototype. I'll attach them or give file paths.
3. Optional: a GitHub repository with existing code or components I'd like to reuse. Say I can skip this one.
I might add a sentence about what to change. After I reply, don't ask anything else, including about anything I skipped.

Then build it without check-ins. Make reasonable choices and list them at the end instead of asking. Stop only for a blocker you can't work around, such as a missing or incompatible Node.js or design system documentation you can't open, and tell me exactly what you need.

1. Source: ${
        base
          ? `${syncBase.charAt(0).toUpperCase()}${syncBase.slice(1).replace("and tell me.", "and note it in your summary.")} If my checkout is on ${base} with no uncommitted changes, fast-forward it with \`git pull --ff-only\` and use it. Otherwise, read from a temporary copy made with \`git worktree add --detach ${path.join(parent, "replica-starter-source")} <base>\`, using another name if that path exists, and remove it with \`git worktree remove\` once the prototype is created.`
          : noBase
      } ${safety}
2. Create: Pick a starter from \`starters/catalog.tsv\`: \`coreai\` if my design system is CoreAI, otherwise \`minimal\`. Name the prototype after what the screenshots show, create \`~/replica-prototypes\` if it doesn't exist, and from that checkout run \`bash scripts/create-prototype-repo.sh --starter <id> ~/replica-prototypes/<name>\`. Never reuse or overwrite an existing folder; add a number to the name instead. On native Windows, use Git Bash as \`docs/prototype-repository-setup.md\` describes.
3. Prepare: In the new folder, check \`node --version\` against \`engines.node\` in its \`package.json\`, then run \`npm ci\` with my existing npm configuration. If I named a design system package, install it there as well.
4. Capture the design system: Read my documentation and fill in the new folder's \`.agents/context/\` from the matching templates in \`.agents/context-templates/\`. Use only my sources, the screenshots, the repository I named, if any, and the starter's own files, and mark anything you inferred as \`proposed-default\`. Extend any context the starter already has rather than replacing it.
5. Reuse my code: Skip this step if I didn't name a repository. Otherwise, read it without changing it: use a local clone I point to as it is, or make a shallow clone into a temporary folder with \`gh repo clone <owner/repo> <folder> -- --depth 1\` or \`git clone --depth 1\`, and remove that temporary clone at the end. Never commit, push, open issues or pull requests, or change settings in that repository. Find the components, tokens, styles and patterns that match the screenshots, and reuse them in the prototype where sensible, preferring its package if it publishes one, otherwise copying the needed source files. Note what you reused in the new folder's \`.agents/context/\`. If you can't access the repository, continue without it and say so in your summary.
6. Build: This session didn't load the new folder's skills, so read its \`.agents/skills/create-prototype/SKILL.md\` by path and follow the create workflow. Recreate the screenshots 1:1 with my design system's components and tokens, and my repository's components where they fit, apart from any change I asked for. Use realistic sample data and make the main interactions work.
7. Check: Start the dev command from the new folder's README, open the loopback URL it prints, and compare the page with my screenshots. Fix clear differences.

Don't commit, push, publish, create a GitHub repository or connect Hub. Apart from that fast-forward, never change my Replica checkout or any existing folder.

When you're done, reply briefly with the prototype's folder and local URL, the choices you made, and anything you couldn't match. Tell me I can open the folder in the GitHub Copilot app and use the Replica prototype canvas to keep iterating.`,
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

Local Builds need a Linux host with Docker, so don't expect them on macOS or in the devcontainer. Don't commit anything or change shared configuration. Finish with what's running, the checkout and URL, and how to stop each process.`,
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

Never approve Terraform plans, Azure changes, or deletions on my behalf, and never ask me to paste secrets into this chat. Finish with what was created, its URL, the checkout that holds its configuration, and what's left to configure.`,
    },
  ]
}
