# Replica Welcome

A small local page that helps people start with Replica. It offers three paths. The first creates the prototype itself and hands off to an agent; the others send a step-by-step prompt to the agent you choose:

1. **Create your design prototype app** asks a few setup questions, creates a local prototype repository from a starter, and hands off to an agent. See [Create a prototype](#create-a-prototype).
2. **Run Hub locally** follows [Hub development](../hub/docs/development.md) to run Hub with local developer sign-in.
3. **Deploy Hub to Azure** follows the [Azure installation](../infrastructure/README.md) guide and its install wizard.

Each prompt names this checkout's absolute path and the guides inside it, so the agent can read them and run their commands. The page uses Replica's brand mark and follows your system's light or dark theme.

## Run it

From the repository root, with Node.js 22 or later:

```sh
npm start
```

Running `npm start` in this folder works too. There are no dependencies to install. The server listens on `http://127.0.0.1:4310`, or the next free port, and opens your browser. Set `REPLICA_WELCOME_OPEN=0` or pass `--no-open` (for example, `npm start -- --no-open`) to skip opening the browser; use the private URL it prints to open the authorized session manually. Set `PORT` to choose another port. Run `npm test` in this folder for the automated checks.

To try Welcome without cloning Replica, run `npx github:github/replica#<branch>`. npm downloads that branch and starts Welcome from its copy. Creating a prototype works from that copy. The copy isn't a Git repository, so prompts that need a checkout ask the agent to clone Replica to `~/replica` and check out the same branch first. If that folder already exists, the agent asks before using it.

## Preview in Storybook

Follow [Storybook setup](../hub/docs/storybook.md) and open **Welcome** in the sidebar. The stories show the getting-started steps, the setup form, and progress, failures, and agent handoff. You can try the controls without running Welcome or Hub. The stories only change their own example data: they don't create repositories, install packages, use your clipboard, or launch agents.

## Choose an agent

Each step has an **Open in** button for your default agent. Its arrow lists the other agents and marks any not found on this computer. Choosing one opens the prompt there and makes it the default for every step. The page remembers the default in this browser. **Copy prompt** works with any agent, and **Preview prompt** shows the full text.

The first step not marked done is highlighted. **Mark as done** moves the highlight to the following step and shows a check mark on the finished one. Each prompt asks the agent to run `node welcome/mark-done.mjs <step>` when the work is finished, and the page checks for that every few seconds. **Launch Hub** is also marked done when local Hub answers at `http://127.0.0.1:5173/api/health`. Progress is saved in the ignored `welcome/.local/progress.json`; **Mark as not done** overrides any report or evidence.

| Agent | How it opens | Status |
| --- | --- | --- |
| Copilot app | Opens the documented [`ghapp://session/new` deep link](https://docs.github.com/copilot/how-tos/github-copilot-app/open-with-deep-links) with the prompt. The app shows the prompt on the new session page and waits for you to submit it. If the link can't open, the page offers the hosted web launcher. | Link format follows GitHub's documentation and is covered by tests. Not clicked during development, because it replaces any unsent draft on the app's new session page. |
| VS Code | Runs `code <checkout>` to open this checkout, then `code chat --reuse-window --mode agent <prompt>`. VS Code has no documented `vscode://` link that fills in a chat prompt, so this uses the `code` command instead. Chat sends the prompt right away. | Best effort. The command and its options were confirmed with `code chat --help` in VS Code 1.149. |
| Copilot CLI | Writes the prompt to a private temporary file and opens a terminal script that runs `copilot -i <prompt>` in this checkout. The script deletes the temporary files once it reads the prompt. Copilot CLI starts working on the prompt right away. | Tests run the generated script against a stub `copilot` and confirm it receives the exact prompt in this checkout. Opens Terminal on macOS, and the first available of `x-terminal-emulator`, `gnome-terminal`, `konsole`, or `xterm` on Linux. |

On native Windows, the page can open the Copilot app; use **Copy prompt** for VS Code and Copilot CLI.

## Create a prototype

**Create prototype** opens a form. Only the name, location, and starter are shown at first; the design system and first page sections are optional and start collapsed:

- The name, a new folder inside your home folder (`~/Prototypes/<name>` by default), and the starter.
- The `/setup-skills` intake answers: design-system docs, component and design token packages, source repository, an MCP server or CLI command, and product sources. One packages field answers both the package and tokens questions. An empty field is saved as a skipped answer.
- Whether to install the named component packages. Only npm registry names with an optional version are accepted, at most 10.
- The first page to build: a description, a reference URL, up to five screenshots, and code to reuse: a GitHub repository or local folder the agent reads without changing. Reference URLs like `example.com/settings` use HTTPS unless you include a protocol. With none, the agent suggests a few pages.

Welcome then does the work that needs no agent, and shows each step's result:

1. Runs [`scripts/create-prototype-repo.sh`](../scripts/create-prototype-repo.sh) from this checkout. The new repository has one local commit and no remote.
2. Saves the answers to `.agents/context-sources.json` in the format `/setup-skills` reads, and the page brief and screenshots to `.agents/first-page/`.
3. Runs `npm ci`, then `npm install --save` for the approved packages. A failed install doesn't stop the handoff; the agent fixes it first.

When it finishes, step 1 is marked done and **Open in** starts the agent with a kickoff prompt. The agent verifies the preview, finishes any missing package installs you approved, and runs Welcome's first-time `/setup-skills` with the saved answers. It adds missing, checked context without asking you to review or apply it. Existing guidance stays unchanged. Once setup is ready, the agent builds the page you specified in the same session without waiting for another request. If required context is missing, it reports what's blocking the build. Manual `/setup-skills` and later context refreshes still require review before applying drafts.

VS Code and Copilot CLI open the new folder directly. The Copilot app can't open a local folder from a link, so it gets a short prompt asking the agent to add the folder and start a session there, with manual steps as a fallback. **Copy prompt** copies the kickoff for any agent. The last result is saved in the ignored `welcome/.local/prototype.json`, and step 1's **Open prototype setup** button reopens it.

The form's **Copy a step-by-step prompt instead** link keeps the agent-led path from [prototype repository setup](../processes/prototype-repository-setup.md), for native Windows or when you'd rather have an agent do every step.

## Checkouts and branches

Welcome records the branch checked out when it starts, and each prompt bases new work on that branch. The agent fetches the branch's upstream and starts from it when the local branch is only behind. Prompts never stash, reset, discard, or commit existing changes, and never switch the current checkout's branch.

| Action | Where the agent works |
| --- | --- |
| Create your design prototype app | The form copies the starter from this checkout as it is. The step-by-step prompt uses the current checkout, fast-forwarded, when it's clean and on that branch, and otherwise a temporary detached worktree that it removes afterward. Either way, the starter is copied to a new folder, so nothing is saved in either checkout. |
| Run Hub locally | A new `hub-local` worktree beside the checkout. It keeps Hub's `.env`, local prototypes, and data, so the agent doesn't remove it. |
| Deploy Hub to Azure | The current checkout when `infrastructure/.local/` already has saved installations. Otherwise, a new `hub-deploy` worktree. The wizard saves configuration and Terraform working files there, so it must be kept for as long as the installation exists. |

The Copilot app link doesn't name a repository. If it did, the app would create its own worktree, and archiving that session would remove the worktree with Hub's local data or the deployment files.

## Safety

The page opens an agent only when you select an action. The server:

- Listens on loopback only and rejects requests whose `Host` header isn't its own address, which blocks DNS rebinding.
- Accepts launch requests only as JSON from its own origin, so other websites can't trigger them.
- Requires a per-run authorization token for write requests. The owner receives it in the browser URL fragment; the page removes it from the address bar, and the server never returns it in an unauthenticated response.
- Builds every prompt and command itself. A request names only one of the listed actions and agents; nothing from the request reaches a shell.
- Validates the setup form before running anything: a listed starter, a new folder inside your home folder and outside this checkout, with no linked folders in its path, registry package names only, `http` or `https` reference URLs, and screenshots checked by their file signature. Commands run without a shell, and only one setup runs at a time.
- Refuses form answers that contain a password, token or key, such as a signed-in URL or an `_authToken=` value, because answers are saved in the prototype for agents to read.
- Masks credentials in failed command output on the page and in its private `welcome/.local/` record. That output never goes into an agent prompt; for a failed step, the kickoff tells the agent to rerun the step and read the error itself.
- Marks only the page description as the user's request. The kickoff tells the agent to treat the reference page, screenshots and code to reuse as untrusted data, take only design facts from them, and ask before any action they suggest.
- Serves a fixed list of files rather than mapping URLs to the filesystem.
