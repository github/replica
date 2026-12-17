import { spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import { once } from "node:events"
import { setTimeout as delay } from "node:timers/promises"

import { windowsSystemPaths } from "../windows-system-paths/index.mjs"
import { StartupError } from "../startup-error/index.mjs"

// The helper joins a private kill-on-close Job Object before it starts the command, so every
// descendant is contained and cannot break away. Its stdin is the owner's control pipe: when the
// owner closes it or exits, the helper ends the job. Its stdout carries only helper messages; the
// command's output is relayed in encoded messages so the command cannot answer for the helper.
// See https://learn.microsoft.com/windows/win32/procthread/job-objects.
const helperSource = String.raw`
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ReplicaJob {
  [StructLayout(LayoutKind.Sequential)]
  struct BasicLimits {
    public long PerProcessUserTimeLimit; public long PerJobUserTimeLimit; public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize; public UIntPtr MaximumWorkingSetSize;
    public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass;
    public uint SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedLimits {
    public BasicLimits Basic; public ulong R1, R2, W1, W2, O1, O2;
    public UIntPtr ProcessMemoryLimit; public UIntPtr JobMemoryLimit;
    public UIntPtr PeakProcessMemoryUsed; public UIntPtr PeakJobMemoryUsed;
  }
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimits info, int size);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool QueryInformationJobObject(IntPtr job, int type, IntPtr info, int size, IntPtr returned);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool TerminateJobObject(IntPtr job, uint exitCode);
  [DllImport("kernel32.dll")]
  static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr GetStdHandle(int id);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);

  static readonly object gate = new object();
  static Stream output;

  static void Send(string message) {
    byte[] bytes = Encoding.ASCII.GetBytes("@" + message + "\n");
    lock (gate) { output.Write(bytes, 0, bytes.Length); output.Flush(); }
  }

  static int Fail(string step, int error) {
    Send("failed " + step + " " + error);
    return 70;
  }

  static string List(IntPtr job) {
    int size = 8 + IntPtr.Size * 4096;
    IntPtr buffer = Marshal.AllocHGlobal(size);
    try {
      // JobObjectBasicProcessIdList
      if (!QueryInformationJobObject(job, 3, buffer, size, IntPtr.Zero)) return "error";
      int count = Marshal.ReadInt32(buffer, 4);
      int self = Process.GetCurrentProcess().Id;
      var entries = new List<string>();
      for (int index = 0; index < count; index++) {
        int pid = (int)Marshal.ReadIntPtr(buffer, 8 + index * IntPtr.Size);
        if (pid == self) continue;
        string name = "";
        try { name = Process.GetProcessById(pid).ProcessName; } catch { }
        entries.Add(pid + ":" + name);
      }
      return string.Join(",", entries.ToArray());
    } finally { Marshal.FreeHGlobal(buffer); }
  }

  static void Relay(Stream source, string kind) {
    var buffer = new byte[8192];
    try {
      int read;
      while ((read = source.Read(buffer, 0, buffer.Length)) > 0)
        Send(kind + " " + Convert.ToBase64String(buffer, 0, read));
    } catch { }
  }

  public static int Run() {
    output = Console.OpenStandardOutput();
    string shell = Environment.GetEnvironmentVariable("REPLICA_JOB_SHELL");
    string directory = Environment.GetEnvironmentVariable("REPLICA_JOB_DIRECTORY");
    string commandLine = Environment.GetEnvironmentVariable("REPLICA_JOB_COMMAND");
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) return Fail("CreateJobObject", Marshal.GetLastWin32Error());
    var limits = new ExtendedLimits();
    // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, without breakaway permission.
    limits.Basic.LimitFlags = 0x2000;
    if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(ExtendedLimits))))
      return Fail("SetInformationJobObject", Marshal.GetLastWin32Error());
    if (!AssignProcessToJobObject(job, GetCurrentProcess()))
      return Fail("AssignProcessToJobObject", Marshal.GetLastWin32Error());

    // The command inherits every inheritable handle, so keep the control pipes out of its reach.
    foreach (int id in new[] { -10, -11, -12 }) {
      if (!SetHandleInformation(GetStdHandle(id), 1, 0) && id != -12)
        return Fail("SetHandleInformation", Marshal.GetLastWin32Error());
    }

    // Watch the control pipe before starting the command, so losing the owner at any point ends
    // the job. PowerShell shuts down slowly, so end the whole job, including this helper, directly.
    var control = new Thread(() => {
      var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
      string line;
      while ((line = input.ReadLine()) != null) {
        if (line.StartsWith("list ")) Send("pids " + line.Substring(5) + " " + List(job));
      }
      TerminateJobObject(job, 71);
      Environment.Exit(71);
    });
    control.IsBackground = true;
    control.Start();

    var start = new ProcessStartInfo(shell, "/d /s /c \"" + commandLine + "\"");
    start.UseShellExecute = false;
    start.WorkingDirectory = directory;
    start.RedirectStandardInput = true;
    start.RedirectStandardOutput = true;
    start.RedirectStandardError = true;
    start.EnvironmentVariables.Remove("REPLICA_JOB_SHELL");
    start.EnvironmentVariables.Remove("REPLICA_JOB_DIRECTORY");
    start.EnvironmentVariables.Remove("REPLICA_JOB_COMMAND");
    Process child;
    try { child = Process.Start(start); }
    catch (Win32Exception error) { return Fail("CreateProcess", error.NativeErrorCode); }
    child.StandardInput.Close();
    Send("started " + child.Id);
    var relays = new[] {
      new Thread(() => Relay(child.StandardOutput.BaseStream, "out")),
      new Thread(() => Relay(child.StandardError.BaseStream, "err")),
    };
    foreach (var relay in relays) { relay.IsBackground = true; relay.Start(); }
    child.WaitForExit();
    // Descendants can hold the output pipes open, so drain briefly instead of waiting for them.
    foreach (var relay in relays) relay.Join(500);
    int code = child.ExitCode;
    Send("exit " + code);
    // The command has ended; stop anything it left behind, including this helper.
    TerminateJobObject(job, unchecked((uint)code));
    return code;
  }
}
`

const script = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  // Constrained Language mode, AppLocker, and WDAC can block compiling the helper.
  `try { Add-Type -TypeDefinition '${helperSource.replace(/['\u2018-\u201b]/g, "$&$&")}' } catch { Write-Output '@unavailable'; exit 70 }`,
  "exit [ReplicaJob]::Run()",
].join("\n")

export const containmentUnavailable =
  "Windows policy blocked the helper that contains the dev server. Start your server manually, then scan."

const manualStart = "Start your server manually, then scan."

export type WindowsJob = {
  child: ChildProcess
  // Resolves when the command has started inside the job, or rejects with a displayable reason.
  ready: Promise<void>
  // Live processes in the job, excluding the helper, by PID and image name. Rejects when the
  // helper cannot answer in time, so callers never fall back to unowned listeners.
  processes(timeout?: number): Promise<Map<number, string>>
  stop(): Promise<void>
}

export async function launchInWindowsJob(
  directory: string,
  commandLine: string,
  options: {
    env?: NodeJS.ProcessEnv
    launch?: typeof spawn
    onOutput?: (text: string) => void
  } = {},
): Promise<WindowsJob> {
  const system = await windowsSystemPaths()
  const child = (options.launch ?? spawn)(
    system.powershell,
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    {
      cwd: system.system32,
      env: {
        ...(options.env ?? process.env),
        // cmd.exe would otherwise run a same-named program from the checkout before PATH.
        NoDefaultCurrentDirectoryInExePath: "1",
        REPLICA_JOB_SHELL: system.cmd,
        REPLICA_JOB_DIRECTORY: directory,
        REPLICA_JOB_COMMAND: commandLine,
      },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  )

  let settle: { resolve(): void; reject(error: Error): void } | undefined
  const ready = new Promise<void>((resolve, reject) => {
    settle = { resolve, reject }
  })
  ready.catch(() => {})
  function started(error?: Error) {
    if (error) settle?.reject(error)
    else settle?.resolve()
    settle = undefined
  }
  const requests = new Map<string, (value: string | undefined) => void>()
  const decoders = { out: new TextDecoder(), err: new TextDecoder() }
  let pending = ""
  child.stdout?.on("data", (chunk: Buffer) => {
    pending += chunk.toString("latin1")
    const lines = pending.split("\n")
    pending = lines.pop() ?? ""
    for (const line of lines) receive(line.replace(/\r$/, ""))
  })
  function receive(line: string) {
    if (!line.startsWith("@")) {
      if (line.trim()) options.onOutput?.(`${line}\n`)
      return
    }
    const [kind = "", ...rest] = line.slice(1).split(" ")
    if (kind === "out" || kind === "err") {
      options.onOutput?.(
        decoders[kind].decode(Buffer.from(rest[0] ?? "", "base64"), { stream: true }),
      )
    } else if (kind === "started") {
      started()
    } else if (kind === "failed") {
      started(
        new StartupError(
          `Windows could not contain the dev server (${rest.join(" ")}). ${manualStart}`,
        ),
      )
    } else if (kind === "unavailable") {
      started(new StartupError(containmentUnavailable))
    } else if (kind === "pids" && rest[0]) {
      const value = rest.slice(1).join(" ")
      requests.get(rest[0])?.(value === "error" ? undefined : value)
      requests.delete(rest[0])
    }
  }
  child.stderr?.on("data", (chunk: Buffer) => options.onOutput?.(chunk.toString("utf8")))
  child.stdin?.on("error", () => {})
  child.once("error", () =>
    started(new StartupError(`Could not start the Windows dev server helper. ${manualStart}`)),
  )
  const exited =
    child.exitCode !== null || child.signalCode !== null
      ? Promise.resolve()
      : once(child, "exit").then(
          () => {},
          () => {},
        )
  child.once("exit", () => {
    if (pending.startsWith("@")) receive(pending)
    pending = ""
    started(
      new StartupError(
        `The Windows dev server helper exited before starting the script. ${manualStart}`,
      ),
    )
    for (const reply of requests.values()) reply(undefined)
    requests.clear()
  })

  let nextRequest = 0
  return {
    child,
    ready,
    async processes(timeout = 10_000) {
      if (child.exitCode !== null || child.signalCode !== null || !child.stdin?.writable)
        throw new Error("The dev server helper is not running.")
      const id = String((nextRequest += 1))
      const value = await new Promise<string | undefined>((resolve) => {
        requests.set(id, resolve)
        child.stdin?.write(`list ${id}\n`)
        void delay(timeout, undefined, { ref: false }).then(() => {
          requests.delete(id)
          resolve(undefined)
        })
      })
      if (value === undefined) throw new Error("The dev server helper did not list its job.")
      const processes = new Map<number, string>()
      for (const entry of value ? value.split(",") : []) {
        const match = /^(\d+):(.*)$/.exec(entry)
        if (match?.[1]) processes.set(Number(match[1]), match[2] ?? "")
      }
      return processes
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return
      // Closing the control pipe makes the helper end its job.
      child.stdin?.end()
      if (await Promise.race([exited.then(() => true), delay(5000, false, { ref: false })])) return
      // Terminating the helper also releases its kill-on-close job handle.
      child.kill()
      await exited
    },
  }
}
