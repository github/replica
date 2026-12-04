# Replica Welcome

A small local page that helps people start with Replica. It offers three paths and sends a step-by-step prompt to the agent you choose:

1. **Create your design prototype app** follows [prototype repository setup](../docs/prototype-repository-setup.md) to copy a starter into a new local repository.
2. **Run Hub locally** follows [Hub development](../hub/docs/development.md) to run Hub with local developer sign-in.
3. **Deploy Hub to Azure** follows the [Azure installation](../infrastructure/README.md) guide and its install wizard.

Each prompt names this checkout's absolute path and the guides inside it, so the agent can read them and run their commands. The page uses Replica's brand mark and follows your system's light or dark theme.

## Run it

From the repository root, with Node.js 22 or later:

```sh
npm start
```

Running `npm start` in this folder works too. There are no dependencies to install. The server listens on `http://127.0.0.1:4310`, or the next free port, and opens your browser. Set `REPLICA_WELCOME_OPEN=0` or pass `--no-open` (for example, `npm start -- --no-open`) to skip opening the browser, and set `PORT` to choose another port. Run `npm test` in this folder for the automated checks.

## Choose an agent

Each step has an **Open in** button for your default agent. Its arrow lists the other agents and marks any not found on this computer. Choosing one opens the prompt there and makes it the default for every step. The page remembers the default in this browser. **Copy prompt** works with any agent, and **Preview prompt** shows the full text.

The first step not marked done is highlighted. **Mark as done** moves the highlight to the following step and shows a check mark on the finished one. Each prompt asks the agent to run `node welcome/mark-done.mjs <step>` when the work is finished, and the page checks for that every few seconds. **Launch Hub** is also marked done when local Hub answers at `http://127.0.0.1:5173/api/health`. Progress is saved in the ignored `welcome/.local/progress.json`; **Mark as not done** overrides any report or evidence.

| Agent | How it opens | Status |
| --- | --- | --- |
| Copilot app | Opens the documented [`ghapp://session/new` deep link](https://docs.github.com/copilot/how-tos/github-copilot-app/open-with-deep-links) with the prompt. The app shows the prompt on the new session page and waits for you to submit it. If the link can't open, the page offers the hosted web launcher. | Link format follows GitHub's documentation and is covered by tests. Not clicked during development, because it replaces any unsent draft on the app's new session page. |
| VS Code | Runs `code <checkout>` to open this checkout, then `code chat --reuse-window --mode agent <prompt>`. VS Code has no documented `vscode://` link that fills in a chat prompt, so this uses the `code` command instead. Chat sends the prompt right away. | Best effort. The command and its options were confirmed with `code chat --help` in VS Code 1.149. |
| Copilot CLI | Writes the prompt to a private temporary file and opens a terminal script that runs `copilot -i <prompt>` in this checkout. The script deletes the temporary files once it reads the prompt. Copilot CLI starts working on the prompt right away. | Tests run the generated script against a stub `copilot` and confirm it receives the exact prompt in this checkout. Opens Terminal on macOS, and the first available of `x-terminal-emulator`, `gnome-terminal`, `konsole`, or `xterm` on Linux. |

On native Windows, the page can open the Copilot app; use **Copy prompt** for VS Code and Copilot CLI.

## Checkouts and branches

Welcome records the branch checked out when it starts, and each prompt bases new work on that branch. The agent fetches the branch's upstream and starts from it when the local branch is only behind. Prompts never stash, reset, discard, or commit existing changes, and never switch the current checkout's branch.

| Action | Where the agent works |
| --- | --- |
| Create your design prototype app | The current checkout, fast-forwarded, when it's clean and on that branch. Otherwise, a temporary detached worktree that it removes afterward. The starter is copied to a new folder, so nothing is saved in either checkout. |
| Run Hub locally | A new `hub-local` worktree beside the checkout. It keeps Hub's `.env`, local prototypes, and data, so the agent doesn't remove it. |
| Deploy Hub to Azure | The current checkout when `infrastructure/.local/` already has saved installations. Otherwise, a new `hub-deploy` worktree. The wizard saves configuration and Terraform working files there, so it must be kept for as long as the installation exists. |

The Copilot app link doesn't name a repository. If it did, the app would create its own worktree, and archiving that session would remove the worktree with Hub's local data or the deployment files.

## Safety

The page opens an agent only when you select an action. The server:

- Listens on loopback only and rejects requests whose `Host` header isn't its own address, which blocks DNS rebinding.
- Accepts launch requests only as JSON from its own origin, so other websites can't trigger them.
- Builds every prompt and command itself. A request names only one of the listed actions and agents; nothing from the request reaches a shell.
- Serves a fixed list of files rather than mapping URLs to the filesystem.
