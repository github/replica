# Set up a prototype repository

Use this guide when someone points an agent at `github/replica` and asks it to set up a prototyping repository. The first milestone is an independent starter app with a verified local preview. Product guidance, reference components, a shared team baseline, and connection to an operator-managed [Hub](../hub/README.md) are separate milestones.

Include local learning preparation in the first milestone for both new and existing repositories. Users do not need to request it separately.

This guide uses the existing installer and starter workflows. It does not change `/setup-skills`, which drafts the full shared context library on plain setup.

## 1. Resolve the target and requested outcome

Reuse the repository name, destination, references, and decisions already supplied. Ask only for missing information needed for the next action.

Before acting, confirm where you are. Compare the session's working folder with the Replica checkout or prototype path named in the request:

- If the request names an absolute path, work there with absolute paths. Do not change files, branches, or worktrees in a different folder the session happens to be open in, such as another project the app selected.
- If the named path does not exist or is not readable, stop. Report the path and the session's working folder, and ask the user to open the intended folder.
- If the session has no project folder, such as a general chat, read and create only through the named paths. Explain that the fresh-session handoff in step 2 must happen in the new folder.

| Target | Next action |
| --- | --- |
| New local repository | Choose a new directory outside the Replica checkout, then follow step 2. |
| Existing local or GitHub repository | Inspect its instructions, files, Git state, and remote before proposing changes. If it already uses Replica, continue from its current setup state. |
| Existing empty directory or repository | Explain that the installer requires a new destination. Propose creating the starter in a separate directory and reviewing how to integrate it into the intended repository. Get approval before transferring files or changing repository configuration. |
| Existing repository with another app | Agree whether to adapt that app or create a separate prototype repository before installing anything. Preserve existing files and history. |

A local repository needs no GitHub credentials or Hub. If the user also requests a GitHub repository, resolve its owner and visibility before creating it. Follow the host's authorization rules for repository creation, commits, and pushes; local setup alone does not authorize them.

When a reference app is supplied, retain it for the guidance and component work in step 4. A request to create the repository does not require a design-system questionnaire before copying the starter.

## 2. Choose and create the independent starter

Read the [starter catalog](../starters/catalog.tsv) or run either script with `--list`. Each starter is a separate app with its own routing, dependencies, examples and design-system guidance; every copy also gets the shared Replica skills and setup instructions. Reuse an explicit choice from the conversation. Otherwise show the available names and descriptions and ask the user which app to start with. Do not infer the choice from a passing design-system reference. Commands without `--starter` select Minimal.

Use Bash and Git for creation. On native Windows, use Git Bash from the full [Git for Windows](https://gitforwindows.org/) installation. In the GitHub Copilot app, choose **This computer** for a native Windows session, not a WSL environment. Git on `PATH` does not mean Git Bash is available. If Git Bash is missing, report that prerequisite instead of switching environments or installing it without approval.

To use the starter from a local Replica checkout, run this from the checkout root in Bash (Git Bash on Windows):

```bash
bash scripts/create-prototype-repo.sh --list
bash scripts/create-prototype-repo.sh --starter minimal "../my prototype"
```

To use the published starter without cloning Replica, download the installer. To try changes that are not published yet, use the checkout command above. The download needs `curl`, `tar`, and a writable current directory. Use the `curl` and `tar` that come with Git Bash on Windows.

```bash
curl -fLSs https://raw.githubusercontent.com/github/replica/main/scripts/install-starter.sh -o install-starter.sh
```

Read the downloaded script before running it:

```bash
bash ./install-starter.sh --list
bash ./install-starter.sh --starter minimal "./my prototype"
```

Replace `minimal` with the chosen catalog ID.

If the agent is in PowerShell or another shell that cannot run the Bash script, locate `bin\bash.exe` under the actual Git for Windows installation and invoke that executable directly. Do not use a bare `bash` or `bash.exe` from `PATH`; it may point to a different shell or WSL. For example, in PowerShell:

```powershell
$gitBash = 'C:\Program Files\Git\bin\bash.exe' # Use your verified Git for Windows path.
if (-not (Test-Path -LiteralPath $gitBash -PathType Leaf)) {
    throw 'Locate Git for Windows bin\bash.exe, or install Git for Windows with Git Bash.'
}
& $gitBash 'scripts/create-prototype-repo.sh' '--starter' 'minimal' '..\my prototype'
```

Keep the script path, options and destination as separate arguments. For the reviewed download, pass `'./install-starter.sh'` and `'.\my prototype'` instead. If the script starts and returns an error, report the error. Do not retry it in another shell.

Choose a destination that does not exist and whose parent directory exists. Both commands create an independent Git repository with one local commit on `main` and no remote. On native Windows, the creator enables Git long paths for the new repository without changing global Git settings. The commit gives Copilot a starting point for a worktree. If Git cannot make the commit, check your configured Git name, email, signing, or hooks and retry. Setup copies no Replica history, requires no GitHub credentials, and publishes nothing. Creation does not require or install Node.js or app dependencies. This does not change the [Linux or macOS requirements for local Hub Builds](../hub/docs/development.md#build-local-prototype-repositories).

Before asking the user to accept the copied repository's Copilot app configuration, review `.github/github-app.yml` and the startup details in the copied `REPLICA.md`. Explain that session startup can install Copilot CLI globally when missing, install or enable the Replica plugin, and will run `npm ci`.

### Continue in a fresh session

The next steps must run in a fresh session opened in the new folder. A session in the Replica checkout, another project, or a general chat cannot discover the copied local skills. The app can create a worktree from the initial commit. Do not clone again.

1. If the host offers tools to add a local folder and start a session in it, offer to do both. Use them only after the user agrees, and pass the kickoff below as the new session's first message.
2. Otherwise, give the exact manual steps: **Sessions → + → Open folder**, select the new folder, then start a new session in that folder. Tell the user to check that the session shows the new folder's name before pasting the kickoff, and not to paste it into a general chat.

Before ending the originating session, provide a paste-ready kickoff message headed **Prompt 1: Continue prototype repository setup**. A new session does not inherit the previous conversation. The kickoff must:

- Start with a location check: "If this session's working folder isn't `<absolute repository path>`, stop and tell me how to open that folder."
- State the user's goal, repository path, chosen starter ID and name, supplied references, and requested milestone.
- List completed actions, blockers, and the next step. For Windows, include which shell ran creation and whether Copilot Startup was checked.
- List settled decisions. Do not carry over permission for installation, global changes, commits, pushes, publishing, or Hub connection; the new session asks again before each one.
- Tell the new session to follow the copied repository's `AGENTS.md` and resume this guide at step 3.
- Link to this guide at the commit the starter came from, not `main`, so both sessions follow the same version: `https://github.com/github/replica/blob/<commit>/processes/prototype-repository-setup.md#3-verify-the-existing-app-locally`. Get the commit with `git rev-parse HEAD` in the checkout that ran creation. If the guide is not available at that URL, include steps 3 through 5 inline instead.
- Carry forward any existing learning connection or opt-out, and the runtime path and revision if known. Include learning preparation in the next steps.

The new session reuses settled answers and checks which actions remain applicable.

## 3. Verify the existing app locally

Check `node --version` against `engines.node` in the copied `package.json`. Reuse a compatible installed runtime. On macOS or Linux, obtain approval before installing Node.js, nodenv, or node-build, or changing shell configuration.

The fresh session does not receive the setup output. Check the evidence before asking: whether `node_modules` exists, whether `copilot plugin list` shows the Replica plugin enabled and where it is loaded from, and which canvas providers this session can see. Ask the user to inspect the setup output only when that evidence is missing or contradictory. If dependencies are missing, get approval before running `npm ci`. Copilot Startup uses the app's own command runner. On native Windows, successful creation or a terminal `npm ci` does not verify Startup. Dependency installation success does not prove that the current session loaded the canvas.

Follow the copied `REPLICA.md` **Connect the Replica canvas** and **Canvas preflight** sections for plugin activation and recovery. Complete that preflight before starting a preview. Use the selected app's README and package scripts for its run commands; do not assume another starter's routes or port. Reuse an existing responsive server when appropriate, and open the actual printed URL. Verify that the included app renders; a successful dependency install or HTTP response alone is not a rendered check.

This milestone checks the existing starter page without building product UI. Report a missing runtime, unavailable canvas, or failed preview with its specific recovery step. Hub connection is not required for local preview.

For later prototype work, follow the copied [local preview policy](../starters/shared/REPLICA-AGENTS.md#implicit-user-authorization-for-routine-local-prototype-execution) and [branch selection instructions](../starters/shared/REPLICA-AGENTS.md#choose-a-prototype-branch). A build request covers running the local preview, not committing or publishing.

### Prepare local learning

Follow [Prepare local learning](../starters/shared/REPLICA.md#prepare-local-learning) as part of normal setup, without waiting for a separate request. This prepares the connection; it does not grant consent to save or analyze chats.

If this repository already has a verified Hub connection, recommend [connecting the agent to Hub's learnings](../starters/shared/REPLICA.md#connect-an-agent-to-hub) when supported. Hub remains optional; declining that connection does not disable local learning.

For an existing repository, preserve its app and instructions. As part of the agreed Replica adoption or update, add the [learning instructions](../starters/shared/REPLICA-AGENTS.md#learning-from-prototype-work) to its existing agent guidance if they are missing. Use absolute guide URLs when the linked Replica guides are not copied into that repository. Do not replace its instructions with the entire starter file or rerun starter creation.

If the repository has no line-ending policy, follow [Line endings](../starters/shared/SETUP.md#line-endings) to propose one. New starters already include it.

## 4. Continue only to the requested milestone

| Requested outcome | Continue with |
| --- | --- |
| Local starter and preview | Report the verified state. Then ask once what the user wants to prototype and which design system or product it should follow, and offer `/setup-skills` for that guidance. Do not start it without their answer. No guidance authoring or Hub setup is needed just to inspect the included app. |
| Product or design-system setup | Run the new repository's `/setup-skills` with the supplied sources. Reuse prior answers. Follow its source intake, installation approval, draft review, and separate activation steps. |
| Reference-based starting UI | Complete the applicable guidance setup, then use the local `create-prototype` skill to build the requested shell or page. Establish whether components come from an installable package, permitted source reuse, or newly authored components. Verify the rendered result against the authorized reference. |
| Shared team baseline | Complete the applicable guidance setup, [prepare useful starting pages](../docs/prototype-environment.md#3-prepare-useful-starting-pages), and review them together. Then [share the baseline on GitHub](#share-the-baseline-on-github). |
| Hosted Builds and reviews | Treat Hub as a separate operator-managed service, not part of starter installation. A configured Hub can import GitHub Actions Builds, host previews, and store reviews. Public share links require a separate deployment opt-in. Use the current [Hub deployment](../hub/docs/deployment.md) and [Azure installation](../infrastructure/README.md) guides instead of old release instructions. |

Guidance drafts are not active guidance. Installed tokens or packages are not proof that reference components are usable or that a shell resembles the reference. Keep those outcomes distinct.

### Share the baseline on GitHub

After reviewing the starter files, guidance, and starting pages, use the intended empty GitHub repository or create one with the agreed owner and visibility. Connect it as a remote named `origin`, commit any reviewed changes, and push the intended default branch only when authorized. For an existing shared repository, follow its contribution process to merge the reviewed changes instead of replacing its remote or history. Ask an engineer for help with these Git steps if needed.

Verify the repository's actual default branch contains the intended baseline before calling it ready for teammates. A local preview is not evidence of a published Hub Build.

## 5. Report what is ready

Finish with a short status summary based on observed results. Distinguish **verified**, **blocked**, **not checked**, and **not requested** rather than saying only "setup complete."

Cover the runtime and dependencies, current-session canvas availability, rendered preview and URL, guidance activation, reference components or shell, default-branch baseline, and Hub publishing only as applicable. Name the next blocker and its recovery action. Preserve this summary across a required session handoff.

Report the learning connection separately from consent. Say whether it is connected, awaiting a restart, unavailable, or explicitly disabled, and whether consent is still needed.
