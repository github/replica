import { execFile, spawn } from "node:child_process"
import { access, chmod, mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export const AGENT_IDS = ["copilot-app", "vscode", "copilot-cli"]

export class LaunchError extends Error {
  constructor(message, { fallbackUrl } = {}) {
    super(message)
    this.fallbackUrl = fallbackUrl
  }
}

export const defaultSystem = {
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  exists: (file) =>
    access(file).then(
      () => true,
      () => false,
    ),
  run: (command, args) =>
    new Promise((resolve, reject) => {
      execFile(command, args, { timeout: 15_000 }, (error, _stdout, stderr) => {
        if (error) reject(new Error(stderr.trim() || error.message))
        else resolve()
      })
    }),
  runDetached: (command, args) =>
    new Promise((resolve, reject) => {
      const child = spawn(command, args, { detached: true, stdio: "ignore" })
      child.once("error", reject)
      child.once("spawn", () => {
        child.unref()
        resolve()
      })
    }),
  makeTempDir: () => mkdtemp(path.join(os.tmpdir(), "replica-welcome-")),
  writeFile,
  chmod,
}

// The documented app link opens the new session page; nothing is sent until the user submits.
// https://docs.github.com/copilot/how-tos/github-copilot-app/open-with-deep-links
export function copilotAppLinks(prompt) {
  const appLink = `ghapp://session/new?mode=interactive&prompt=${encodeURIComponent(prompt)}`
  const launcherUrl = `https://github.com/copilot/app/launch?open=${encodeURIComponent(appLink)}`
  return { appLink, launcherUrl }
}

export async function detectAgents(system = defaultSystem) {
  return {
    "copilot-app": await detectCopilotApp(system),
    vscode: Boolean(await findVsCode(system)),
    "copilot-cli": Boolean(await findExecutable("copilot", system)),
  }
}

export async function openUrl(url, system = defaultSystem) {
  if (system.platform === "darwin") return system.run("open", [url])
  if (system.platform === "win32")
    return system.run("rundll32", ["url.dll,FileProtocolHandler", url])
  return system.run("xdg-open", [url])
}

export async function launchAgent({ agent, prompt, repoRoot }, system = defaultSystem) {
  if (agent === "copilot-app") return launchCopilotApp(prompt, system)
  if (agent === "vscode") return launchVsCode(prompt, repoRoot, system)
  if (agent === "copilot-cli") return launchCopilotCli(prompt, repoRoot, system)
  throw new LaunchError(`Unknown agent "${agent}".`)
}

async function launchCopilotApp(prompt, system) {
  const { appLink, launcherUrl } = copilotAppLinks(prompt)
  try {
    await openUrl(appLink, system)
  } catch {
    throw new LaunchError(
      "The GitHub Copilot app didn't open. It may not be installed. Try the web launcher, or copy the prompt.",
      { fallbackUrl: launcherUrl },
    )
  }
}

async function launchVsCode(prompt, repoRoot, system) {
  if (system.platform === "win32") {
    throw new LaunchError(
      "Opening VS Code from this page isn't supported on Windows yet. Copy the prompt instead.",
    )
  }
  const code = await findVsCode(system)
  if (!code) {
    throw new LaunchError(
      "VS Code's code command wasn't found. In VS Code, run \"Shell Command: Install 'code' command in PATH\", then restart this page's server.",
    )
  }
  // Focus a window on the checkout first so the chat session can reach its files.
  await system.run(code, [repoRoot])
  await system.run(code, ["chat", "--reuse-window", "--mode", "agent", prompt])
}

async function launchCopilotCli(prompt, repoRoot, system) {
  if (system.platform === "win32") {
    throw new LaunchError(
      "Opening a terminal from this page isn't supported on Windows yet. Copy the prompt instead.",
    )
  }
  const copilot = await findExecutable("copilot", system)
  if (!copilot) {
    throw new LaunchError(
      "Copilot CLI wasn't found. Install it with npm install -g @github/copilot, then restart this page's server.",
    )
  }

  // The prompt travels through a private file so no user-visible text is ever parsed by a shell.
  const directory = await system.makeTempDir()
  const promptFile = path.join(directory, "prompt.txt")
  const script = path.join(directory, "start-copilot.command")
  await system.writeFile(promptFile, prompt, { mode: 0o600 })
  await system.writeFile(
    script,
    [
      "#!/bin/bash",
      `cd ${shellQuote(repoRoot)} || exit 1`,
      `prompt="$(cat ${shellQuote(promptFile)})"`,
      `rm -rf ${shellQuote(directory)}`,
      `exec ${shellQuote(copilot)} -i "$prompt"`,
      "",
    ].join("\n"),
    { mode: 0o700 },
  )
  await system.chmod(script, 0o700)

  if (system.platform === "darwin") return system.run("open", ["-a", "Terminal", script])

  for (const [terminal, args] of [
    ["x-terminal-emulator", ["-e", script]],
    ["gnome-terminal", ["--", script]],
    ["konsole", ["-e", script]],
    ["xterm", ["-e", script]],
  ]) {
    const executable = await findExecutable(terminal, system)
    if (executable) return system.runDetached(executable, args)
  }
  throw new LaunchError(
    "No supported terminal was found. Copy the prompt and run copilot yourself.",
  )
}

async function detectCopilotApp(system) {
  if (system.platform !== "darwin") return null
  for (const root of ["/Applications", path.join(system.home, "Applications")]) {
    if (await system.exists(path.join(root, "GitHub Copilot.app"))) return true
  }
  return false
}

async function findVsCode(system) {
  const onPath = await findExecutable("code", system)
  if (onPath || system.platform !== "darwin") return onPath
  for (const root of ["/Applications", path.join(system.home, "Applications")]) {
    const bundled = path.join(
      root,
      "Visual Studio Code.app",
      "Contents",
      "Resources",
      "app",
      "bin",
      "code",
    )
    if (await system.exists(bundled)) return bundled
  }
  return null
}

async function findExecutable(name, system) {
  const names = system.platform === "win32" ? [`${name}.exe`, `${name}.cmd`] : [name]
  for (const directory of (system.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const candidate of names) {
      const file = path.join(directory, candidate)
      if (await system.exists(file)) return file
    }
  }
  return null
}

function shellQuote(value) {
  return `'${value.replaceAll("'", `'\\''`)}'`
}
