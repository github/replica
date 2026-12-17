# Create your first local prototype

This guide walks you through creating a prototype repository from the Replica starter, previewing it beside your Copilot conversation, adding your team's design guidance, and building a useful first prototype.

You can prototype locally without Hub, Docker, a domain, or a GitHub repository. Publishing Builds and saved reviews need a configured [Hub](../hub/README.md).

For a quick trial, stop once the app works in the canvas in step 4. Continue through steps 5 and 6 to build with your team's guidance.

- **Joining a team repository?** Follow [Get started with Replica](getting-started.md) instead.
- **Want an agent to set it up for you?** Point it at [prototype repository setup](../processes/prototype-repository-setup.md).

## 1. Prepare your computer

Check that you have:

- **The [GitHub Copilot app](https://github.com/features/ai/github-app)**, installed and signed in.
- **[Git](https://git-scm.com/)**, with `user.name` and `user.email` configured. The installer uses them for the new repository's first commit.
- **[Node.js](https://nodejs.org/) and npm**, matching `engines.node` in the chosen starter's `package.json`. npm comes with Node.js.
- **Bash, `curl`, and `tar`** to download and run the starter installer. On native Windows, use [Git Bash](../processes/prototype-repository-setup.md#2-choose-and-create-the-independent-starter).
- **`lsof`** on macOS and Linux for canvas server discovery. Windows uses the built-in `netstat` and PowerShell, which **Start dev server** also uses to contain the scripts it starts.

The installer does not install Node.js or change your shell configuration. Creating a local starter does not need GitHub repository access or [GitHub CLI](https://cli.github.com/). Install and sign in to GitHub CLI later, with `gh auth login --hostname github.com`, when you push the repository to GitHub or connect it to Hub; the canvas uses it for branch and Hub checks. You can use a Copilot plan or [connect your own model provider](https://docs.github.com/en/copilot/how-tos/github-copilot-app/use-byok-models).

## 2. Create the repository from the starter

A starter is a ready-made app to build your prototype from. The [starter catalog](../starters/catalog.tsv) lists the available apps; **Minimal** is a small React app to adapt to your own design system.

The installer creates a new folder, `my-prototype` in the example below. Choose a name that is not already in use. The folder is an independent local Git repository with the copied files saved in an initial commit on `main`. The installer does not create a GitHub repository, set a remote, or publish anything.

1. In a terminal, go to the directory where you want the new folder, then download the installer:

   ```sh
   curl -fLSs https://raw.githubusercontent.com/github/replica/main/scripts/install-starter.sh -o install-starter.sh
   ```

2. Review the installer, then list the available apps:

   ```sh
   bash install-starter.sh --list
   ```

3. Run the installer with your chosen catalog ID and folder name:

   ```sh
   bash install-starter.sh --starter minimal my-prototype
   ```

4. In Copilot, choose **Sessions → + → Open folder** and open the new folder.
5. Review `.github/github-app.yml` and the copied `REPLICA.md` before accepting the repository configuration. Session setup can install Copilot CLI if it is missing, install the Replica plugin, and run `npm ci`.
6. Start a fresh session in the new repository so Copilot discovers its included skills. Check that the session shows the new folder's name before you paste a kickoff prompt; a general chat or another project's session can't continue setup.

**If creation fails:** resolve the reported Git identity, signing, or hook error, then retry. The installer doesn't change your Git configuration, and it removes an incomplete folder if the initial commit fails.

**Ready to continue:** the new repository is open in Copilot.

## 3. Enable the Replica canvas

The Replica canvas shows your running prototype beside your conversation. Check the session setup output for plugin or dependency failures; successful dependency installation does not mean the canvas is enabled.

Follow [Install and enable the canvas](getting-started.md#3-install-and-enable-the-canvas), then return here.

**Ready to continue:** **+ → Canvas → Replica prototype** opens the canvas in a fresh session. You do not need to connect it to Hub.

## 4. Run the app in the canvas

Try the starter app before changing it. Ask Copilot:

```text
Run this repository's app locally and show it in the Replica canvas.
Use the run commands in its README and the URL printed by the server.
Do not change the app, connect to Hub, or publish anything yet.
```

In the canvas, choose **Connect** beside your app's server. If none is running, choose **Start dev server**. Then try the page's navigation and interactions. Check the preview itself rather than relying on a setup message.

If the page does not appear, ask Copilot to investigate using the app's README, `REPLICA.md`, and `SETUP.md`.

**Ready to continue:** the app works in the canvas. This is enough for a quick trial.

## 5. Add your team's guidance

Give Copilot your team's product and design-system guidance so prototypes follow it. Keep the starter's supplied skills and context.

1. Run `/setup-skills` in your Copilot conversation.
2. Provide approved sources: product documentation, design-system documentation, and any component or token packages your team uses.
3. Review the drafts with your team's usual approval process and request corrections.
4. Give Copilot separate approval to apply the reviewed drafts.
5. Ask Copilot to confirm which guidance is now in use.

Copilot asks before installing packages. Resolve package or app errors before continuing.

**Ready to continue:** the reviewed guidance is in use and the app still runs.

## 6. Build one useful prototype

Choose one small task to explore and describe what someone should be able to do. For example:

```text
Build a searchable project list using our approved design-system guidance
and sample data. Include an empty result state and a way to clear the search.
Keep it separate from our live product. Show it in the Replica canvas.
Before editing, check that the reviewed app and guidance are committed.
If guidance changed after setup, ask for my approval to save it in a local
commit before creating the prototype branch. Use a separate branch for this
prototype and leave the default branch unchanged. Ask for approval before
making any commits. Do not push or publish anything.
```

The prompt keeps a reusable starting version on `main` before experimenting. Local commits don't upload or publish anything.

Try the result in the canvas. Test the interactions, check that it uses your team's intended components and patterns, and ask Copilot to revise anything that does not match. To switch scenarios without editing code, [add controls](getting-started.md#5-add-controls).

Use sample data throughout. Keep production credentials and real customer data out of the prototype.

**Ready to continue:** you have a local prototype that uses your team's approved guidance, on a branch separate from the saved starting version.

## Continue when you are ready to share

Keep this repository and the work above; you don't need to repeat it.

- **Share a team starting point without Hub:** sign in to GitHub CLI, confirm the GitHub owner, visibility, and access, then push the reviewed default branch. [Environment setup](prototype-environment.md) covers shared guidance, starting pages, and inviting teammates. Keep prototype work on its separate branch.
- **Publish Builds and review them in Hub:** your organization needs an operator-managed Hub. See [Hub status](../hub/README.md) and [deployment](../hub/docs/deployment.md), then add the repository's [Build workflow](../hub/docs/github-actions-builds.md) once Hub is connected.
