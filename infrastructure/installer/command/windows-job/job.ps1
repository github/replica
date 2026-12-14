$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  Microsoft.PowerShell.Utility\Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class ReplicaInstallerJob {
  [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
    public long TimePerProcess, TimePerJob;
    public uint Flags;
    public UIntPtr MinWorkingSet, MaxWorkingSet;
    public uint MaxProcesses;
    public UIntPtr Affinity;
    public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct Limits {
    public BasicLimits Basic;
    public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [StructLayout(LayoutKind.Sequential)] struct Accounting {
    public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
    public uint Faults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
  }
  [StructLayout(LayoutKind.Sequential)] struct Startup {
    public int Size;
    public IntPtr Reserved, Desktop, Title;
    public uint X, Y, XSize, YSize, XCount, YCount, Fill, Flags;
    public ushort Show, ReservedSize;
    public IntPtr ReservedBytes, Input, Output, Error;
  }
  [StructLayout(LayoutKind.Sequential)] struct Child {
    public IntPtr Process, Thread;
    public uint ProcessId, ThreadId;
  }
  [StructLayout(LayoutKind.Sequential)] struct Security {
    public int Size;
    public IntPtr Descriptor;
    public int Inherit;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attributes, IntPtr name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits info, int size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting info, int size, IntPtr written);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int id);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool PeekNamedPipe(IntPtr pipe, IntPtr output,
    uint size, IntPtr read, IntPtr available, IntPtr left);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AllocConsole();
  [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GenerateConsoleCtrlEvent(uint signal, uint group);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateFile(string path, uint access, uint share, ref Security security, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcess(string program, StringBuilder line, IntPtr processAttributes, IntPtr threadAttributes,
    bool inherit, uint flags, IntPtr environment, string directory, ref Startup startup, out Child child);

  static void Require(bool ok, string step) {
    if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), "Windows command containment failed: " + step + ".");
  }

  static string Take(string name) {
    string value = Environment.GetEnvironmentVariable(name);
    Environment.SetEnvironmentVariable(name, null);
    return value;
  }

  const int Cancelled = 130;
  const int CleanupFailed = unchecked((int)0xe0550001);
  const int ForcedStop = unchecked((int)0xe0550002);

  static bool OwnerAlive(IntPtr pipe) {
    if (PeekNamedPipe(pipe, IntPtr.Zero, 0, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero)) return true;
    int error = Marshal.GetLastWin32Error();
    if (error == 109 || error == 232 || error == 233) return false;
    throw new Win32Exception(error, "Could not check the setup command control pipe.");
  }

  static uint ActiveProcesses(IntPtr job) {
    Accounting info;
    Require(QueryInformationJobObject(job, 1, out info, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero), "verify job cleanup");
    return info.ActiveProcesses;
  }

  static int CompleteJob(IntPtr job, int exitCode, bool commandStarted = true) {
    if (ActiveProcesses(job) == 0) return exitCode;
    if (!TerminateJobObject(job, 1)) return CleanupFailed;
    var deadline = Stopwatch.StartNew();
    while (ActiveProcesses(job) != 0) {
      if (deadline.ElapsedMilliseconds >= 2000) return CleanupFailed;
      Thread.Sleep(20);
    }
    // The leader's exit status cannot describe work that its descendants did not finish.
    return commandStarted ? ForcedStop : exitCode;
  }

  public static int Run() {
    string program = Take("REPLICA_WINDOWS_JOB_PROGRAM");
    string line = Take("REPLICA_WINDOWS_JOB_COMMAND_LINE");
    string directory = Take("REPLICA_WINDOWS_JOB_DIRECTORY");
    Environment.SetEnvironmentVariable("PSModulePath", Take("REPLICA_WINDOWS_JOB_MODULE_PATH"));
    Environment.SetEnvironmentVariable("TEMP", Take("REPLICA_WINDOWS_JOB_TEMP"));
    Environment.SetEnvironmentVariable("TMP", Take("REPLICA_WINDOWS_JOB_TMP"));
    var pipe = GetStdHandle(-10);
    var output = GetStdHandle(-11);
    var error = GetStdHandle(-12);
    var control = Console.OpenStandardInput();
    var ready = Console.OpenStandardOutput();
    if (!OwnerAlive(pipe)) return Cancelled;

    // Give the owned process group a console for Ctrl+Break, without using the operator's console.
    Require(FreeConsole() && AllocConsole(), "create command console");
    ShowWindow(GetConsoleWindow(), 0);
    var child = new Child();
    var job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
    Require(job != IntPtr.Zero, "create job");
    IntPtr input = new IntPtr(-1);
    bool assigned = false;
    try {
      var limits = new Limits();
      limits.Basic.Flags = 0x2000; // KILL_ON_JOB_CLOSE, without breakaway permission.
      Require(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(Limits))), "set job limits");
      var security = new Security { Size = Marshal.SizeOf(typeof(Security)), Inherit = 1 };
      input = CreateFile("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero);
      Require(input != new IntPtr(-1), "open child input");
      Require(SetHandleInformation(pipe, 1, 0), "isolate the control pipe");
      var startup = new Startup {
        Size = Marshal.SizeOf(typeof(Startup)), Flags = 0x100,
        Input = input, Output = output, Error = error
      };
      // Start suspended in a new console process group so it cannot run before assignment and acknowledgement.
      Require(CreateProcess(program, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, true, 0x204,
        IntPtr.Zero, directory, ref startup, out child), "start suspended process");
      Require(AssignProcessToJobObject(job, child.Process), "assign process to job");
      assigned = true;
      if (!OwnerAlive(pipe)) return CompleteJob(job, Cancelled, false);
      ready.WriteByte(1);
      ready.Flush();
      if (control.ReadByte() != 1 || !OwnerAlive(pipe))
        return CompleteJob(job, Cancelled, false);
      Require(ResumeThread(child.Thread) != uint.MaxValue, "resume process");
      try {
        Stopwatch grace = null;
        uint code = Cancelled;
        for (;;) {
          if (grace == null && !OwnerAlive(pipe)) {
            if (ActiveProcesses(job) == 0) return Cancelled;
            grace = Stopwatch.StartNew();
            // Give Terraform a chance to persist state and release its lock.
            if (!GenerateConsoleCtrlEvent(1, child.ProcessId))
              return CompleteJob(job, Cancelled);
          }
          if (grace != null) {
            if (ActiveProcesses(job) == 0) return Cancelled;
            if (grace.ElapsedMilliseconds >= 5000)
              return CompleteJob(job, Cancelled);
            Thread.Sleep(25);
          } else {
            uint result = WaitForSingleObject(child.Process, 25);
            Require(result == 0 || result == 258, "wait for process");
            if (result != 0) continue;
            if (!OwnerAlive(pipe)) continue;
            Require(GetExitCodeProcess(child.Process, out code), "get exit code");
            break;
          }
        }
        var drain = Stopwatch.StartNew();
        while (ActiveProcesses(job) != 0 && drain.ElapsedMilliseconds < 250) Thread.Sleep(20);
        return CompleteJob(job, unchecked((int)code));
      } catch {
        return CleanupFailed;
      }
    } finally {
      if (child.Process != IntPtr.Zero) {
        if (!assigned) TerminateProcess(child.Process, 1);
        CloseHandle(child.Process);
        CloseHandle(child.Thread);
      }
      if (input != new IntPtr(-1)) CloseHandle(input);
      CloseHandle(job);
    }
  }
}
'@
  exit [ReplicaInstallerJob]::Run()
} catch {
  [Console]::Error.WriteLine('Could not securely run the setup command in a Windows Job Object. Check local Windows PowerShell policy and permissions.')
  exit 1
}
