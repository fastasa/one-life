param(
  [Parameter(Mandatory = $true)]
  [string]$CommandLine,

  [string]$WorkingDirectory = (Get-Location).Path
)

$ErrorActionPreference = "Stop"
if ($env:OS -ne "Windows_NT") {
  throw "runWithRestrictedToken.ps1 is only supported on Windows"
}

$nativeSource = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class OneLifeRestrictedProcess
{
    private const uint TOKEN_ALL_ACCESS = 0x000F01FF;
    private const uint CREATE_NO_WINDOW = 0x08000000;
    private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    private const uint INFINITE = 0xFFFFFFFF;
    private const uint STARTF_USESHOWWINDOW = 0x00000001;
    private const uint STARTF_USESTDHANDLES = 0x00000100;
    private const int STD_INPUT_HANDLE = -10;
    private const int STD_OUTPUT_HANDLE = -11;
    private const int STD_ERROR_HANDLE = -12;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public uint cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public uint dwX;
        public uint dwY;
        public uint dwXSize;
        public uint dwYSize;
        public uint dwXCountChars;
        public uint dwYCountChars;
        public uint dwFillAttribute;
        public uint dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public uint dwProcessId;
        public uint dwThreadId;
    }

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int standardHandle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr process, uint desiredAccess, out IntPtr token);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SaferCreateLevel(
        uint scopeId,
        uint levelId,
        uint openFlags,
        out IntPtr levelHandle,
        IntPtr reserved);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SaferComputeTokenFromLevel(
        IntPtr levelHandle,
        IntPtr inputToken,
        out IntPtr outputToken,
        uint flags,
        IntPtr reserved);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool SaferCloseLevel(IntPtr levelHandle);

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessAsUser(
        IntPtr token,
        string applicationName,
        StringBuilder commandLine,
        IntPtr processAttributes,
        IntPtr threadAttributes,
        bool inheritHandles,
        uint creationFlags,
        IntPtr environment,
        string currentDirectory,
        ref STARTUPINFO startupInfo,
        out PROCESS_INFORMATION processInformation);

    [DllImport("userenv.dll", SetLastError = true)]
    private static extern bool CreateEnvironmentBlock(out IntPtr environment, IntPtr token, bool inherit);

    [DllImport("userenv.dll", SetLastError = true)]
    private static extern bool DestroyEnvironmentBlock(IntPtr environment);

    public static int Run(string applicationName, string commandLine, string workingDirectory)
    {
        IntPtr sourceToken = IntPtr.Zero;
        IntPtr restrictedToken = IntPtr.Zero;
        IntPtr environment = IntPtr.Zero;
        IntPtr saferLevel = IntPtr.Zero;
        PROCESS_INFORMATION process = new PROCESS_INFORMATION();

        try
        {
            if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, out sourceToken))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "OpenProcessToken failed");
            if (!SaferCreateLevel(2, 0x00020000, 0, out saferLevel, IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "SaferCreateLevel failed");
            if (!SaferComputeTokenFromLevel(saferLevel, sourceToken, out restrictedToken, 0, IntPtr.Zero))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "SaferComputeTokenFromLevel failed");

            var startup = new STARTUPINFO {
                cb = (uint)Marshal.SizeOf<STARTUPINFO>(),
                dwFlags = STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES,
                wShowWindow = 0,
                hStdInput = GetStdHandle(STD_INPUT_HANDLE),
                hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE),
                hStdError = GetStdHandle(STD_ERROR_HANDLE)
            };
            if (!CreateEnvironmentBlock(out environment, restrictedToken, true))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateEnvironmentBlock failed");
            var mutableCommandLine = new StringBuilder(commandLine);
            if (!CreateProcessAsUser(
                restrictedToken,
                applicationName,
                mutableCommandLine,
                IntPtr.Zero,
                IntPtr.Zero,
                true,
                CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
                environment,
                workingDirectory,
                ref startup,
                out process))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateProcessAsUser failed");

            WaitForSingleObject(process.hProcess, INFINITE);
            uint exitCode;
            if (!GetExitCodeProcess(process.hProcess, out exitCode))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "GetExitCodeProcess failed");
            return unchecked((int)exitCode);
        }
        finally
        {
            if (process.hThread != IntPtr.Zero) CloseHandle(process.hThread);
            if (process.hProcess != IntPtr.Zero) CloseHandle(process.hProcess);
            if (environment != IntPtr.Zero) DestroyEnvironmentBlock(environment);
            if (saferLevel != IntPtr.Zero) SaferCloseLevel(saferLevel);
            if (restrictedToken != IntPtr.Zero) CloseHandle(restrictedToken);
            if (sourceToken != IntPtr.Zero) CloseHandle(sourceToken);
        }
    }
}
'@

Add-Type -TypeDefinition $nativeSource -Language CSharp

$shellPath = $env:ComSpec
$fullCommandLine = '"' + $shellPath + '" /d /c "' + $CommandLine + '"'
$exitCode = [OneLifeRestrictedProcess]::Run($shellPath, $fullCommandLine, $WorkingDirectory)
exit $exitCode
