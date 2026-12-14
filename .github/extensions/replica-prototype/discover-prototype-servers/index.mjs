import { realpath, stat } from "node:fs/promises"
import path from "node:path"
import {
  discoverRegisteredPrototypeServers,
  readPreviewRegistrationId,
} from "../discover-registered-prototype-servers/index.mjs"
import { runCommand } from "../run-command/index.mjs"
import { windowsSystemPaths } from "../windows-system-paths/index.mjs"
export async function discoverPrototypeServers(repositoryPath, options = {}) {
  const root = await realpath(repositoryPath)
  const windows = (options.platform ?? process.platform) === "win32"
  const owned = windows && options.ownedProcesses
  const listeners = windows
    ? await discoverWindowsListeners(
        root,
        options.runCommand || runCommand,
        options.systemPaths || windowsSystemPaths,
        options.ownedProcesses,
      )
    : await discoverUnixListeners(root, options.runCommand || runCommand)
  if (owned && "error" in listeners) throw new Error(listeners.error)
  // Owned scans accept only the exact loopback origins the OS reported for owned processes.
  const ownedOrigins = ("servers" in listeners && listeners.origins) || new Map()
  function isOwnedOrigin(url, pid) {
    const { origin } = new URL(url)
    return pid === undefined
      ? [...ownedOrigins.values()].some((origins) => origins.has(origin))
      : Boolean(ownedOrigins.get(pid)?.has(origin))
  }
  const fetch = options.fetch || globalThis.fetch
  // Owned scans never request a URL that no owned process is listening on.
  const request = owned
    ? (input, init) =>
        isOwnedOrigin(input instanceof Request ? input.url : input)
          ? fetch(input, init)
          : Promise.reject(new TypeError("No owned process is listening at this address."))
    : fetch
  const discovered = await discoverRegisteredPrototypeServers(root, request)
  const { warnings } = discovered
  const registrations = owned
    ? discovered.registrations.filter(({ server }) => isOwnedOrigin(server.url, server.pid))
    : discovered.registrations
  const candidates = new Map(registrations.map(({ server }) => [server.url, server]))
  const registered = new Set(candidates.keys())
  if ("error" in listeners) {
    if (!candidates.size) throw new Error(listeners.error)
    warnings.push(
      windows
        ? "Could not check for unregistered servers. Check that netstat and PowerShell are available."
        : "Could not check for unregistered servers. Check that lsof is available.",
    )
  } else {
    const registeredListeners = registrations.map(({ id, server }) => ({
      id,
      pid: server.pid,
      url: new URL(server.url),
    }))
    const aliases = await Promise.all(
      listeners.servers.map(async (server) => {
        const url = URL.parse(server.url)
        if (!url) return false
        if (registeredListeners.some((listener) => listener.url.origin === url.origin)) return true
        // A wildcard listener may be reported at a different loopback address.
        const samePort = registeredListeners.filter(
          (listener) =>
            listener.pid === server.pid &&
            listener.url.protocol === url.protocol &&
            listener.url.port === url.port,
        )
        if (!samePort.length) return false
        const id = await readPreviewRegistrationId(url, request)
        return samePort.some((listener) => listener.id === id)
      }),
    )
    for (const [index, server] of listeners.servers.entries()) {
      if (!aliases[index]) candidates.set(server.url, server)
    }
  }
  const servers = []
  const registeredOrigins = new Set([...registered].map((url) => new URL(url).origin))
  const alternatives = ("servers" in listeners && listeners.alternatives) || new Map()
  await Promise.all(
    [...candidates.values()].map(async (candidate) => {
      // Unregistered listeners include helpers like language and agent servers; only pages matter.
      const report = registered.has(candidate.url)
      const urls = report
        ? [candidate.url]
        : [
            candidate.url,
            ...(alternatives.get(candidate.url) ?? []).filter(
              (url) => !registeredOrigins.has(new URL(url).origin),
            ),
          ]
      for (const url of urls) {
        try {
          const response = await request(url, {
            signal: AbortSignal.timeout(2000),
            redirect: "manual",
            headers: { Accept: "text/html" },
          })
          await response.body?.cancel()
          if (!response.ok || !/\btext\/html\b/i.test(response.headers.get("content-type") || "")) {
            if (report)
              warnings.push(`${url} did not return an HTML page (HTTP ${response.status}).`)
            continue
          }
          // One process and port is listed once, at the first loopback address serving a page.
          servers.push(url === candidate.url ? candidate : { ...candidate, url })
          return
        } catch (error) {
          if (!report) continue
          warnings.push(
            `${url} could not be checked: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
    }),
  )
  servers.sort((a, b) => a.url.localeCompare(b.url))
  warnings.sort()
  return { servers, warnings }
}
async function discoverUnixListeners(root, command) {
  const listeners = await command("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"], root)
  if (!hasLsofOutput(listeners))
    return {
      error: `Could not inspect running servers: ${!listeners.ok ? listeners.error : "Invalid lsof output."}`,
    }
  const processes = new Map()
  let current
  for (const line of listeners.stdout.split("\n")) {
    if (/^p\d+$/.test(line)) {
      current = { pid: Number(line.slice(1)), command: "", addresses: [] }
      processes.set(current.pid, current)
    } else if (current && line.startsWith("c")) {
      current.command = line.slice(1)
    } else if (current && line.startsWith("n")) {
      current.addresses.push(line.slice(1))
    }
  }
  // Copilot providers serve their own HTML panels, not prototype applications.
  for (const [pid, processInfo] of processes) {
    if (pid === process.pid || /^(copilot|github)$/.test(processInfo.command)) processes.delete(pid)
  }
  if (!processes.size) return { servers: [] }
  const directories = await command(
    "lsof",
    ["-a", "-p", [...processes.keys()].join(","), "-d", "cwd", "-Fn"],
    root,
  )
  if (!hasLsofOutput(directories))
    return {
      error: `Could not inspect server working directories: ${!directories.ok ? directories.error : "Invalid lsof output."}`,
    }
  let pid
  for (const line of directories.stdout.split("\n")) {
    if (/^p\d+$/.test(line)) pid = Number(line.slice(1))
    else if (line.startsWith("n") && pid !== undefined) {
      const processInfo = processes.get(pid)
      if (processInfo) processInfo.directory = line.slice(1)
    }
  }
  const servers = []
  for (const processInfo of processes.values()) {
    if (!processInfo.directory) continue
    const relative = path.relative(root, processInfo.directory)
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      continue
    for (const address of processInfo.addresses) {
      const match = /^(\*|0\.0\.0\.0|127(?:\.\d+){3}|\[::\]|\[::1\]):(\d+)$/.exec(address)
      if (!match?.[1]) continue
      const host =
        match[1] === "[::1]" || match[1] === "[::]"
          ? "[::1]"
          : match[1].startsWith("127.")
            ? match[1]
            : "127.0.0.1"
      const url = `http://${host}:${match[2]}/`
      servers.push({
        url,
        pid: processInfo.pid,
        command: processInfo.command,
        directory: processInfo.directory,
      })
    }
  }
  return { servers }
}
// Reads only the listed processes and stays within PowerShell's Constrained Language mode. Other
// users' executable paths and command lines are unreadable without elevation, so their listeners
// stay unattributed.
function windowsProcessScript(pids) {
  return `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$processes = @(Get-CimInstance Win32_Process -Filter '${pids.map((pid) => `ProcessId=${pid}`).join(" OR ")}' |
  Select-Object @{ n = 'pid'; e = { [int]$_.ProcessId } }, @{ n = 'name'; e = { [string]$_.Name } },
    @{ n = 'executablePath'; e = { [string]$_.ExecutablePath } },
    @{ n = 'commandLine'; e = { [string]$_.CommandLine } })
$json = ConvertTo-Json -Compress -Depth 2 -InputObject $processes
# The console code page cannot represent every path, so emit ASCII JSON escapes.
-join @(foreach ($character in $json.ToCharArray()) {
  if ([int]$character -lt 128) { $character } else { '\\u{0:x4}' -f [int]$character }
})
`
}
async function discoverWindowsListeners(root, command, systemPaths, ownedProcesses) {
  const system = await systemPaths().catch(() => undefined)
  if (!system)
    return { error: "Could not inspect running servers: the Windows system folder is unavailable." }
  const netstat = await command(system.netstat, ["-ano"], system.system32, {
    env: system.env,
    timeout: 15_000,
  })
  if (!netstat.ok) return { error: `Could not inspect running servers: ${netstat.error}` }
  const listeners = new Map()
  for (const line of netstat.stdout.split(/\r?\n/)) {
    // State names are localized and may contain spaces, but only listening TCP sockets have an
    // unspecified remote address.
    const match = /^\s*TCP\s+(\S+):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s+\S.*?\s+(\d+)\s*$/.exec(line)
    if (!match?.[1] || !match[2] || !match[3]) continue
    const [, address, port, pid] = match
    const host =
      address === "[::]" || address === "[::1]"
        ? "[::1]"
        : /^127(?:\.\d{1,3}){3}$/.test(address)
          ? address
          : address === "0.0.0.0"
            ? "127.0.0.1"
            : undefined
    if (!host || Number(port) <= 0 || Number(port) >= 65536) continue
    // A dual-stack socket is reported once per address family. Rows for one process and port are
    // probed as one candidate, trying each address until one serves a page.
    const key = `${pid}:${port}`
    const existing = listeners.get(key)
    if (!existing) {
      listeners.set(key, { host, hosts: new Set([host]), port: Number(port), pid: Number(pid) })
      continue
    }
    existing.hosts.add(host)
    if ((existing.host === "[::1]" && host !== "[::1]") || host === "127.0.0.1")
      existing.host = host
  }
  // PIDs 0 and 4 are the idle process and the kernel, which hosts http.sys listeners.
  const pids = [...new Set([...listeners.values()].map(({ pid }) => pid))].filter(
    (pid) => pid > 4 && pid !== process.pid,
  )
  if (!pids.length) return { servers: [] }
  const processes = new Map()
  if (ownedProcesses) {
    const owned = await ownedProcesses().catch(() => undefined)
    if (!owned) return { error: "Could not inspect server processes: their owner is unavailable." }
    for (const pid of pids) {
      const name = owned.get(pid)
      if (name !== undefined) processes.set(pid, { name: name || "node", directory: root })
    }
    const origins = new Map()
    for (const { hosts, port, pid } of listeners.values()) {
      if (!processes.has(pid)) continue
      const set = origins.get(pid) ?? new Set()
      for (const observed of hosts) {
        // Normalized like URL origins, so default ports and HTTPS registrations still match.
        for (const protocol of ["http", "https"])
          set.add(new URL(`${protocol}://${observed}:${port}`).origin)
      }
      origins.set(pid, set)
    }
    return { ...windowsServers(listeners.values(), processes), origins }
  }
  const result = await command(
    system.powershell,
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(windowsProcessScript(pids), "utf16le").toString("base64"),
    ],
    system.system32,
    // A cold WMI service can take more than 30 seconds to answer on a busy machine.
    { env: system.env, timeout: 60_000 },
  )
  const reported = result.ok ? readWindowsProcesses(result.stdout) : undefined
  if (!reported)
    return {
      error: `Could not inspect server processes: ${!result.ok ? result.error : "Invalid PowerShell output."}`,
    }
  await Promise.all(
    reported.map(async ({ pid, name, executablePath, commandLine }) => {
      // Copilot providers serve their own HTML panels, not prototype applications.
      if (!pids.includes(pid) || /^(copilot|github)(\.exe)?$/i.test(name)) return
      if (await isInsideCheckout(root, executablePath, commandLine))
        processes.set(pid, { name: name.replace(/\.exe$/i, ""), directory: root })
    }),
  )
  return windowsServers(listeners.values(), processes)
}
function windowsServers(listeners, processes) {
  const servers = []
  const alternatives = new Map()
  for (const { host, hosts, port, pid } of listeners) {
    const processInfo = processes.get(pid)
    if (!processInfo) continue
    const url = `http://${host}:${port}/`
    servers.push({ url, pid, command: processInfo.name, directory: processInfo.directory })
    const others = [...hosts].filter((other) => other !== host)
    if (others.length)
      alternatives.set(
        url,
        others.map((other) => `http://${other}:${port}/`),
      )
  }
  return { servers, alternatives }
}
function readWindowsProcesses(stdout) {
  let value
  try {
    value = stdout.trim() ? JSON.parse(stdout) : []
  } catch {
    return undefined
  }
  // Windows PowerShell 5.1 serializes a one-item array as its item.
  const processes = value == null ? [] : Array.isArray(value) ? value : [value]
  return processes.every(
    (entry) =>
      !!entry &&
      typeof entry === "object" &&
      typeof entry.pid === "number" &&
      typeof entry.name === "string" &&
      typeof entry.executablePath === "string" &&
      typeof entry.commandLine === "string",
  )
    ? processes
    : undefined
}
// Windows exposes another process's working directory only through native APIs, so a listener
// belongs to the checkout only when its executable, or the script Node was asked to run, is a file
// inside it. Other command-line values are not evidence of ownership.
async function isInsideCheckout(root, executablePath, commandLine) {
  if (await isCheckoutFile(root, executablePath)) return true
  if (!/^node(\.exe)?$/i.test(path.win32.basename(executablePath))) return false
  const script = nodeEntryScript(splitWindowsCommandLine(commandLine))
  return script !== undefined && (await isCheckoutFile(root, script))
}
// Node options that read the next argument, and flags that dev tool shims commonly pass. Any other
// option might consume the entry point, so the process stays unattributed.
const nodeValueOptions =
  /^(?:-r|--require|--import|--loader|--experimental-loader|-C|--conditions|--env-file|--title)$/
const nodeFlags =
  /^--(?:no-warnings|no-deprecation|enable-source-maps|preserve-symlinks(?:-main)?|inspect(?:-brk)?|expose-gc|trace-warnings|trace-deprecation|trace-uncaught)$/
function nodeEntryScript(args) {
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index] ?? ""
    if (arg === "--") return args[index + 1]
    if (!arg.startsWith("-")) return arg
    if (nodeValueOptions.test(arg)) index += 1
    // Evaluated code has no entry script, even when later arguments name checkout files.
    else if (/^--(?!eval=|print=)[\w-]+=/.test(arg)) continue
    else if (!nodeFlags.test(arg)) return undefined
  }
  return undefined
}
async function isCheckoutFile(root, candidate) {
  // Skip relative and UNC paths so attribution never depends on the scanner's working directory or
  // reaches network shares.
  if (!/^[a-z]:[\\/]/i.test(candidate)) return false
  const file = await realpath(path.win32.resolve(candidate)).catch(() => undefined)
  if (
    !file ||
    !(await stat(file).then(
      (info) => info.isFile(),
      () => false,
    ))
  )
    return false
  const relative = path.win32.relative(root, file)
  return (
    !!relative &&
    relative !== ".." &&
    !relative.startsWith(`..${path.win32.sep}`) &&
    !path.win32.isAbsolute(relative)
  )
}
// Follows the CommandLineToArgvW quoting rules that Node and the C runtime use.
function splitWindowsCommandLine(commandLine) {
  const args = []
  let current = ""
  let quoted = false
  let started = false
  for (let index = 0; index < commandLine.length; index += 1) {
    const character = commandLine[index]
    if (character === "\\") {
      let slashes = 0
      while (commandLine[index + slashes] === "\\") slashes += 1
      index += slashes - 1
      if (commandLine[index + 1] === '"') {
        current += "\\".repeat(Math.floor(slashes / 2))
        index += 1
        if (slashes % 2) current += '"'
        else quoted = !quoted
      } else {
        current += "\\".repeat(slashes)
      }
      started = true
    } else if (character === '"') {
      quoted = !quoted
      started = true
    } else if (!quoted && (character === " " || character === "\t")) {
      if (started) args.push(current)
      current = ""
      started = false
    } else {
      current += character
      started = true
    }
  }
  if (started) args.push(current)
  return args
}
function hasLsofOutput(result) {
  // lsof uses exit 1 for no matches, including processes that exited between reads.
  return (
    typeof result.stdout === "string" &&
    (result.ok || (result.exitCode === 1 && result.stderr === ""))
  )
}
