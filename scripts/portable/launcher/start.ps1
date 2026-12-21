<#
.SYNOPSIS
    Portable startup manager for Discord Clone Windows x64.
    Initializes local PostgreSQL 18 on first run, starts bundled Node.js 24 Express+SPA+Socket.IO server,
    verifies readiness before launching the browser, and protects existing persistent data.
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$PortableRoot,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path $PortableRoot).Path

function Write-StepLog {
    param([string]$Message, [string]$Color = "Gray", [string]$LogFile = "")
    Write-Host $Message -ForegroundColor $Color
    if ($LogFile) {
        $stamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
        Add-Content -Path $LogFile -Value "[$stamp] $Message" -Encoding UTF8 -ErrorAction SilentlyContinue
    }
}

function New-RandomToken {
    param([int]$Length = 32)
    $chars = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    $bytes = New-Object byte[] $Length
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    $sb = New-Object System.Text.StringBuilder
    for ($i = 0; $i -lt $Length; $i++) {
        $null = $sb.Append($chars[$bytes[$i] % $chars.Length])
    }
    return $sb.ToString()
}

function Test-LoopbackPortFree {
    param([int]$Port)
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
        $listener.Start()
        $listener.Stop()
        return $true
    } catch {
        return $false
    }
}

function Find-FreeLoopbackPort {
    param([int]$PreferredPort, [int]$MaxSearch = 20)
    for ($p = $PreferredPort; $p -lt ($PreferredPort + $MaxSearch); $p++) {
        if (Test-LoopbackPortFree -Port $p) {
            return $p
        }
    }
    throw "No free loopback port found near $PreferredPort."
}

function Test-OwnedProcessAlive {
    param([string]$PidFile, [string]$ExpectedExePath)
    if (-not (Test-Path $PidFile)) { return $null }
    try {
        $meta = Get-Content $PidFile -Raw | ConvertFrom-Json
        if (-not $meta.pid) { return $null }
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($meta.pid)" -ErrorAction SilentlyContinue
        if (-not $proc) { return $null }
        if ($proc.ExecutablePath -and ($proc.ExecutablePath.ToLowerInvariant() -eq $ExpectedExePath.ToLowerInvariant())) {
            return $meta
        }
        return $null
    } catch {
        return $null
    }
}

function Start-DetachedNoWindowProcess {
    param(
        [string]$ExePath,
        [string]$ArgumentsLine,
        [string]$WorkingDir,
        [string]$StdOutLog,
        [string]$StdErrLog
    )

    if (-not ("PortableSilentLauncher" -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class PortableSilentLauncher {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFOEX {
        public STARTUPINFO StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_ATTRIBUTES {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public bool bInheritHandle;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFileW(
        string lpFileName, uint dwDesiredAccess, uint dwShareMode,
        ref SECURITY_ATTRIBUTES lpSecurityAttributes, uint dwCreationDisposition,
        uint dwFlagsAndAttributes, IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(
        IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(
        IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute,
        IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessW(
        string lpApplicationName, string lpCommandLine,
        IntPtr lpProcessAttributes, IntPtr lpThreadAttributes,
        bool bInheritHandles, uint dwCreationFlags,
        IntPtr lpEnvironment, string lpCurrentDirectory,
        ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    public static int Start(string exe, string argsLine, string cwd, string outLog, string errLog) {
        var sa = new SECURITY_ATTRIBUTES {
            nLength = Marshal.SizeOf<SECURITY_ATTRIBUTES>(),
            bInheritHandle = true
        };
        const uint GENERIC_READ = 0x80000000;
        const uint FILE_APPEND_SYNCHRONIZE = 0x00100004;
        const uint SHARE_RW = 3;
        const uint OPEN_EXISTING = 3;
        const uint OPEN_ALWAYS = 4;
        const uint FILE_ATTRIBUTE_NORMAL = 0x80;

        IntPtr hNull = CreateFileW("NUL", GENERIC_READ, SHARE_RW, ref sa, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr hOut = CreateFileW(outLog, FILE_APPEND_SYNCHRONIZE, SHARE_RW, ref sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr hErr = CreateFileW(errLog, FILE_APPEND_SYNCHRONIZE, SHARE_RW, ref sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr INVALID = new IntPtr(-1);
        if (hNull == INVALID || hOut == INVALID || hErr == INVALID) {
            int err = Marshal.GetLastWin32Error();
            if (hNull != INVALID) CloseHandle(hNull);
            if (hOut != INVALID) CloseHandle(hOut);
            if (hErr != INVALID) CloseHandle(hErr);
            throw new Exception("Failed to open log/nul handles (Win32 " + err + ")");
        }

        IntPtr lpSize = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref lpSize);
        IntPtr attrList = Marshal.AllocHGlobal(lpSize);
        IntPtr[] handles = new IntPtr[] { hNull, hOut, hErr };
        IntPtr pHandles = Marshal.AllocHGlobal(IntPtr.Size * handles.Length);
        bool attrInitialized = false;

        try {
            if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref lpSize)) {
                throw new Exception("InitializeProcThreadAttributeList failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }
            attrInitialized = true;
            Marshal.Copy(handles, 0, pHandles, handles.Length);
            const int PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002;
            if (!UpdateProcThreadAttribute(
                attrList, 0, new IntPtr(PROC_THREAD_ATTRIBUTE_HANDLE_LIST),
                pHandles, new IntPtr(IntPtr.Size * handles.Length), IntPtr.Zero, IntPtr.Zero)) {
                throw new Exception("UpdateProcThreadAttribute failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }

            var siEx = new STARTUPINFOEX();
            siEx.StartupInfo.cb = Marshal.SizeOf<STARTUPINFOEX>();
            siEx.StartupInfo.dwFlags = 0x00000101; // STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES
            siEx.StartupInfo.wShowWindow = 0; // SW_HIDE
            siEx.StartupInfo.hStdInput = hNull;
            siEx.StartupInfo.hStdOutput = hOut;
            siEx.StartupInfo.hStdError = hErr;
            siEx.lpAttributeList = attrList;

            // CREATE_NO_WINDOW (0x08000000) keeps one headless console shared across postgres --forkchild
            // without triggering Windows Terminal / OpenConsole windows, while CREATE_NEW_PROCESS_GROUP
            // decouples Ctrl+C and EXTENDED_STARTUPINFO_PRESENT isolates inherited handles.
            const uint CREATE_NO_WINDOW = 0x08000000;
            const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;
            const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
            uint flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | EXTENDED_STARTUPINFO_PRESENT;

            string cmdLine = string.IsNullOrEmpty(argsLine)
                ? ("\"" + exe + "\"")
                : ("\"" + exe + "\" " + argsLine);

            PROCESS_INFORMATION pi;
            if (!CreateProcessW(exe, cmdLine, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, cwd, ref siEx, out pi)) {
                throw new Exception("CreateProcessW failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);
            return pi.dwProcessId;
        } finally {
            if (attrInitialized) DeleteProcThreadAttributeList(attrList);
            Marshal.FreeHGlobal(attrList);
            Marshal.FreeHGlobal(pHandles);
            CloseHandle(hNull);
            CloseHandle(hOut);
            CloseHandle(hErr);
        }
    }
}
"@
    }

    return [PortableSilentLauncher]::Start($ExePath, $ArgumentsLine, $WorkingDir, $StdOutLog, $StdErrLog)
}

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "       DISCORD CLONE PORTABLE" -ForegroundColor Cyan
function Start-DetachedNoWindowProcess {
    param(
        [string]$ExePath,
        [string]$ArgumentsLine,
        [string]$WorkingDir,
        [string]$StdOutLog,
        [string]$StdErrLog
    )

    if (-not ("PortableSilentLauncher" -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class PortableSilentLauncher {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFOEX {
        public STARTUPINFO StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_ATTRIBUTES {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public bool bInheritHandle;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFileW(
        string lpFileName, uint dwDesiredAccess, uint dwShareMode,
        ref SECURITY_ATTRIBUTES lpSecurityAttributes, uint dwCreationDisposition,
        uint dwFlagsAndAttributes, IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(
        IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(
        IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute,
        IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessW(
        string lpApplicationName, string lpCommandLine,
        IntPtr lpProcessAttributes, IntPtr lpThreadAttributes,
        bool bInheritHandles, uint dwCreationFlags,
        IntPtr lpEnvironment, string lpCurrentDirectory,
        ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    public static int Start(string exe, string argsLine, string cwd, string outLog, string errLog) {
        var sa = new SECURITY_ATTRIBUTES {
            nLength = Marshal.SizeOf<SECURITY_ATTRIBUTES>(),
            bInheritHandle = true
        };
        const uint GENERIC_READ = 0x80000000;
        const uint FILE_APPEND_SYNCHRONIZE = 0x00100004;
        const uint SHARE_RW = 3;
        const uint OPEN_EXISTING = 3;
        const uint OPEN_ALWAYS = 4;
        const uint FILE_ATTRIBUTE_NORMAL = 0x80;

        IntPtr hNull = CreateFileW("NUL", GENERIC_READ, SHARE_RW, ref sa, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr hOut = CreateFileW(outLog, FILE_APPEND_SYNCHRONIZE, SHARE_RW, ref sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr hErr = CreateFileW(errLog, FILE_APPEND_SYNCHRONIZE, SHARE_RW, ref sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr INVALID = new IntPtr(-1);
        if (hNull == INVALID || hOut == INVALID || hErr == INVALID) {
            int err = Marshal.GetLastWin32Error();
            if (hNull != INVALID) CloseHandle(hNull);
            if (hOut != INVALID) CloseHandle(hOut);
            if (hErr != INVALID) CloseHandle(hErr);
            throw new Exception("Failed to open log/nul handles (Win32 " + err + ")");
        }

        IntPtr lpSize = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref lpSize);
        IntPtr attrList = Marshal.AllocHGlobal(lpSize);
        IntPtr[] handles = new IntPtr[] { hNull, hOut, hErr };
        IntPtr pHandles = Marshal.AllocHGlobal(IntPtr.Size * handles.Length);
        bool attrInitialized = false;

        try {
            if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref lpSize)) {
                throw new Exception("InitializeProcThreadAttributeList failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }
            attrInitialized = true;
            Marshal.Copy(handles, 0, pHandles, handles.Length);
            const int PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002;
            if (!UpdateProcThreadAttribute(
                attrList, 0, new IntPtr(PROC_THREAD_ATTRIBUTE_HANDLE_LIST),
                pHandles, new IntPtr(IntPtr.Size * handles.Length), IntPtr.Zero, IntPtr.Zero)) {
                throw new Exception("UpdateProcThreadAttribute failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }

            var siEx = new STARTUPINFOEX();
            siEx.StartupInfo.cb = Marshal.SizeOf<STARTUPINFOEX>();
            siEx.StartupInfo.dwFlags = 0x00000101; // STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES
            siEx.StartupInfo.wShowWindow = 0; // SW_HIDE
            siEx.StartupInfo.hStdInput = hNull;
            siEx.StartupInfo.hStdOutput = hOut;
            siEx.StartupInfo.hStdError = hErr;
            siEx.lpAttributeList = attrList;

            // CREATE_NO_WINDOW (0x08000000) keeps one headless console shared across postgres --forkchild
            // without triggering Windows Terminal / OpenConsole windows, while CREATE_NEW_PROCESS_GROUP
            // decouples Ctrl+C and EXTENDED_STARTUPINFO_PRESENT isolates inherited handles.
            const uint CREATE_NO_WINDOW = 0x08000000;
            const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;
            const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
            uint flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | EXTENDED_STARTUPINFO_PRESENT;

            string cmdLine = string.IsNullOrEmpty(argsLine)
                ? ("\"" + exe + "\"")
                : ("\"" + exe + "\" " + argsLine);

            PROCESS_INFORMATION pi;
            if (!CreateProcessW(exe, cmdLine, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, cwd, ref siEx, out pi)) {
                throw new Exception("CreateProcessW failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);
            return pi.dwProcessId;
        } finally {
            if (attrInitialized) DeleteProcThreadAttributeList(attrList);
            Marshal.FreeHGlobal(attrList);
            Marshal.FreeHGlobal(pHandles);
            CloseHandle(hNull);
            CloseHandle(hOut);
            CloseHandle(hErr);
        }
    }
}
"@
    }

    return [PortableSilentLauncher]::Start($ExePath, $ArgumentsLine, $WorkingDir, $StdOutLog, $StdErrLog)
}

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host ""

# 1. Verify Windows x64 architecture
if (-not [Environment]::Is64BitOperatingSystem) {
    Write-Host "[FAIL] 64-bit Windows (x64) is required." -ForegroundColor Red
    exit 1
}

# 2. Check writable folder permissions
$DataDir = Join-Path $Root "data"
$PgDataDir = Join-Path $DataDir "postgres"
$UploadsDir = Join-Path $DataDir "uploads"
$LogsDir = Join-Path $DataDir "logs"
$PidsDir = Join-Path $DataDir "pids"
$ConfigDir = Join-Path $DataDir "config"
$LauncherLog = Join-Path $LogsDir "launcher.log"

try {
    foreach ($d in @($DataDir, $PgDataDir, $UploadsDir, $LogsDir, $PidsDir, $ConfigDir)) {
        if (-not (Test-Path $d)) {
            New-Item -ItemType Directory -Force -Path $d | Out-Null
        }
    }
    $probeFile = Join-Path $DataDir ".write-check.tmp"
    Set-Content -Path $probeFile -Value "ok" -Encoding ASCII
    Remove-Item -Path $probeFile -Force -ErrorAction SilentlyContinue
} catch {
    Write-Host "[FAIL] Target folder is not writable: $Root" -ForegroundColor Red
    Write-Host "       Extract the ZIP to a writable user folder such as Desktop or Documents." -ForegroundColor Yellow
    exit 1
}

# 3. Validate bundled runtimes and application artifacts exist
$NodeExe = Join-Path $Root "runtime\node\node.exe"
$PgBin = Join-Path $Root "runtime\postgresql\bin"
$PostgresExe = Join-Path $PgBin "postgres.exe"
$InitDbExe = Join-Path $PgBin "initdb.exe"
$PgCtlExe = Join-Path $PgBin "pg_ctl.exe"
$PgIsReadyExe = Join-Path $PgBin "pg_isready.exe"
$PsqlExe = Join-Path $PgBin "psql.exe"
$CreatedbExe = Join-Path $PgBin "createdb.exe"
$ServerJs = Join-Path $Root "app\api\dist\server.js"
$SeedJs = Join-Path $Root "app\api\dist\bootstrap\portableSeed.js"
$WebDist = Join-Path $Root "app\web\dist"
$WebIndex = Join-Path $WebDist "index.html"
$SchemaSql = Join-Path $Root "bootstrap\schema.sql"

$requiredFiles = @(
    $NodeExe, $PostgresExe, $InitDbExe, $PgCtlExe, $PgIsReadyExe,
    $PsqlExe, $CreatedbExe, $ServerJs, $SeedJs, $WebIndex, $SchemaSql
)

foreach ($reqFile in $requiredFiles) {
    if (-not (Test-Path $reqFile)) {
        Write-StepLog "[FAIL] Required portable runtime file is missing: $reqFile" "Red" $LauncherLog
        exit 1
    }
}

# Prepend bundled PostgreSQL bin cleanly inside current session for child tools only
$OriginalPath = $env:PATH
$env:PATH = "$PgBin;" + (Join-Path $Root "runtime\node") + ";$env:SystemRoot\System32;$env:SystemRoot"

# Verify bundled Node runs cleanly
try {
    $nodeVer = & $NodeExe -v
    if ($LASTEXITCODE -ne 0) { throw "Node exited with $LASTEXITCODE" }
    Write-StepLog "[OK] Bundled Node.js ready ($nodeVer)" "Green" $LauncherLog
} catch {
    Write-StepLog "[FAIL] Bundled Node.js failed to execute: $_" "Red" $LauncherLog
    exit 1
}

# 4. Load or generate local installation secrets cleanly (never shipped in ZIP)
$SecretsFile = Join-Path $ConfigDir "portable.json"
if (Test-Path $SecretsFile) {
    $cfg = Get-Content $SecretsFile -Raw | ConvertFrom-Json
    $pgUser = if ($cfg.pgUser) { [string]$cfg.pgUser } else { "postgres" }
    $pgPass = [string]$cfg.pgPassword
    $sessionSecret = [string]$cfg.sessionSecret
    $preferredPgPort = if ($cfg.preferredPgPort) { [int]$cfg.preferredPgPort } else { 55434 }
    $preferredWebPort = if ($cfg.preferredWebPort) { [int]$cfg.preferredWebPort } else { 8088 }
} else {
    $pgUser = "postgres"
    $pgPass = New-RandomToken -Length 28
    $sessionSecret = New-RandomToken -Length 48
    $preferredPgPort = 55434
    $preferredWebPort = 8088
    $newCfg = @{
        pgUser           = $pgUser
        pgPassword       = $pgPass
        sessionSecret    = $sessionSecret
        preferredPgPort  = $preferredPgPort
        preferredWebPort = $preferredWebPort
        createdAt        = (Get-Date).ToString("o")
    }
    $newCfg | ConvertTo-Json | Set-Content -Path $SecretsFile -Encoding ASCII
}

# 5. Check running state or resolve conflict-free loopback ports
$PgPidFile = Join-Path $PidsDir "postgres.pid"
$NodePidFile = Join-Path $PidsDir "node.pid"
$RuntimeStateFile = Join-Path $PidsDir "runtime-state.json"

$existingPg = Test-OwnedProcessAlive -PidFile $PgPidFile -ExpectedExePath $PostgresExe
$existingNode = Test-OwnedProcessAlive -PidFile $NodePidFile -ExpectedExePath $NodeExe

if ($existingPg) {
    $PgPort = [int]$existingPg.port
    Write-StepLog "[OK] Bundled PostgreSQL already active on 127.0.0.1:$PgPort" "Green" $LauncherLog
} else {
    $PgPort = Find-FreeLoopbackPort -PreferredPort $preferredPgPort
    if ($PgPort -ne $preferredPgPort) {
        Write-StepLog "[WARN] Port $preferredPgPort busy; using free loopback port $PgPort for PostgreSQL." "Yellow" $LauncherLog
    }
}

if ($existingNode) {
    $WebPort = [int]$existingNode.port
} else {
    $WebPort = Find-FreeLoopbackPort -PreferredPort $preferredWebPort
    if ($WebPort -ne $preferredWebPort) {
        Write-StepLog "[WARN] Port $preferredWebPort busy; using free loopback port $WebPort for Discord Clone." "Yellow" $LauncherLog
    }
}

# 6. First-run PostgreSQL cluster initialization (never overwrite existing cluster!)
$PgVersionFile = Join-Path $PgDataDir "PG_VERSION"
$IsFirstInit = -not (Test-Path $PgVersionFile)
if ($IsFirstInit) {
    Write-StepLog "[INFO] First launch detected: initializing bundled PostgreSQL 18 database..." "Yellow" $LauncherLog
    $PwTmp = Join-Path $ConfigDir ".pgpass.tmp"
    $InitLog = Join-Path $LogsDir "initdb.log"
    try {
        # Write UTF-8 without BOM so initdb reads exact password cleanly
        [System.IO.File]::WriteAllText($PwTmp, $pgPass, (New-Object System.Text.UTF8Encoding($false)))
        $initArgs = @(
            "-D", $PgDataDir,
            "-U", $pgUser,
            "--pwfile=$PwTmp",
            "--encoding=UTF8",
            "--locale=C",
            "--auth-local=scram-sha-256",
            "--auth-host=scram-sha-256"
        )
        & $InitDbExe @initArgs 1>> $InitLog 2>&1
        if ($LASTEXITCODE -ne 0) {
            throw "initdb failed with exit code $LASTEXITCODE. See $InitLog"
        }

        # Enforce loopback binding in postgresql.conf
        $pgConf = Join-Path $PgDataDir "postgresql.conf"
        Add-Content -Path $pgConf -Value "`r`nlisten_addresses = '127.0.0.1'`r`nmax_connections = 100`r`n" -Encoding ASCII
        Write-StepLog "[OK] PostgreSQL initialized" "Green" $LauncherLog
    } catch {
        Write-StepLog "[FAIL] PostgreSQL initialization failed: $_" "Red" $LauncherLog
        exit 1
    } finally {
        if (Test-Path $PwTmp) {
            Remove-Item -Path $PwTmp -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    Write-StepLog "[OK] PostgreSQL initialized (existing data preserved)" "Green" $LauncherLog
}

# 7. Start bundled PostgreSQL 18 on 127.0.0.1:$PgPort cleanly (decoupled from parent console/pipes)
$PgOutLog = Join-Path $LogsDir "postgres-out.log"
$PgLog = Join-Path $LogsDir "postgres.log"
$env:PGPASSWORD = $pgPass
if (-not $existingPg) {
    try {
        $pmFile = Join-Path $PgDataDir "postmaster.pid"
        if (Test-Path $pmFile) {
            $oldPid = ((Get-Content $pmFile -TotalCount 1 -ErrorAction SilentlyContinue) + "").Trim()
            $oldAlive = if ($oldPid -match '^\d+$') { Get-Process -Id ([int]$oldPid) -ErrorAction SilentlyContinue } else { $null }
            if (-not $oldAlive) {
                Remove-Item -Path $pmFile -Force -ErrorAction SilentlyContinue
            }
        }
        $pgArgsLine = "-D `"$PgDataDir`" -p $PgPort -h 127.0.0.1"
        $null = Start-DetachedNoWindowProcess -ExePath $PostgresExe -ArgumentsLine $pgArgsLine -WorkingDir $PgBin -StdOutLog $PgOutLog -StdErrLog $PgLog
    } catch {
        Write-StepLog "[FAIL] PostgreSQL failed to start: $_" "Red" $LauncherLog
        exit 1
    }
}

# Verify PostgreSQL readiness cleanly
$pgReady = $false
for ($i = 0; $i -lt 20; $i++) {
    & $PgIsReadyExe -h 127.0.0.1 -p $PgPort -U $pgUser -q
    if ($LASTEXITCODE -eq 0) {
        $pgReady = $true
        break
    }
    Start-Sleep -Milliseconds 500
}
if (-not $pgReady) {
    Write-StepLog "[FAIL] Bundled PostgreSQL did not become ready on 127.0.0.1:$PgPort." "Red" $LauncherLog
    exit 1
}

# Record tracked PostgreSQL master PID safely
$PostmasterPidFile = Join-Path $PgDataDir "postmaster.pid"
if (Test-Path $PostmasterPidFile) {
    $pmPidLine = (Get-Content $PostmasterPidFile -TotalCount 1).Trim()
    if ($pmPidLine -match '^\d+$') {
        @{
            pid        = [int]$pmPidLine
            port       = $PgPort
            executable = $PostgresExe
            dataDir    = $PgDataDir
            startedAt  = (Get-Date).ToString("o")
        } | ConvertTo-Json | Set-Content -Path $PgPidFile -Encoding ASCII
    }
}
Write-StepLog "[OK] PostgreSQL running (127.0.0.1:$PgPort)" "Green" $LauncherLog

# 8. Create discord_clone database if missing and run schema + first-run seed cleanly
try {
    $dbRaw = & $PsqlExe -h 127.0.0.1 -p $PgPort -U $pgUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='discord_clone'"
    $dbExists = ("$dbRaw").Trim()
    if ($dbExists -ne "1") {
        & $CreatedbExe -h 127.0.0.1 -p $PgPort -U $pgUser -E UTF8 discord_clone
        if ($LASTEXITCODE -ne 0) {
            throw "createdb failed with exit code $LASTEXITCODE"
        }
    }
} catch {
    Write-StepLog "[FAIL] Could not ensure discord_clone database: $_" "Red" $LauncherLog
    exit 1
}

$EncodedPass = [System.Uri]::EscapeDataString($pgPass)
$DatabaseUrl = "postgresql://${pgUser}:${EncodedPass}@127.0.0.1:${PgPort}/discord_clone?schema=public"
$AppUrl = "http://127.0.0.1:$WebPort"

$InitMarker = Join-Path $PgDataDir ".discord_clone_initialized"
if (-not (Test-Path $InitMarker)) {
    Write-StepLog "[INFO] Applying 24-table PostgreSQL schema and loading Pakistani student demo dataset..." "Yellow" $LauncherLog
    $BootstrapLog = Join-Path $LogsDir "bootstrap.log"
    $env:PORTABLE_MODE = "1"
    $env:NODE_ENV = "production"
    $env:DATABASE_URL = $DatabaseUrl
    $env:SESSION_SECRET = $sessionSecret
    $env:PORTABLE_SCHEMA_SQL = $SchemaSql
    $env:UPLOAD_DIR = $UploadsDir
    & $NodeExe $SeedJs 1>> $BootstrapLog 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-StepLog "[FAIL] Database schema/seed bootstrap failed. See $BootstrapLog" "Red" $LauncherLog
        exit 1
    }
    Set-Content -Path $InitMarker -Value (Get-Date).ToString("o") -Encoding ASCII
}

# 9. Start bundled Node.js Express + React SPA + Socket.IO server if not already active
$ApiOutLog = Join-Path $LogsDir "api-out.log"
$ApiErrLog = Join-Path $LogsDir "api-err.log"

if (-not $existingNode) {
    $env:PORTABLE_MODE = "1"
    $env:NODE_ENV = "production"
    $env:PORT = "$WebPort"
    $env:DATABASE_URL = $DatabaseUrl
    $env:SESSION_SECRET = $sessionSecret
    $env:FRONTEND_URL = $AppUrl
    $env:PORTABLE_WEB_DIST = $WebDist
    $env:UPLOAD_DIR = $UploadsDir

    $apiDir = Join-Path $Root "app\api"
    $apiArgsLine = "`"$ServerJs`""
    $nodePid = Start-DetachedNoWindowProcess -ExePath $NodeExe -ArgumentsLine $apiArgsLine -WorkingDir $apiDir -StdOutLog $ApiOutLog -StdErrLog $ApiErrLog

    @{
        pid        = [int]$nodePid
        port       = $WebPort
        executable = $NodeExe
        startedAt  = (Get-Date).ToString("o")
    } | ConvertTo-Json | Set-Content -Path $NodePidFile -Encoding ASCII
}

@{
    webPort    = $WebPort
    pgPort     = $PgPort
    appUrl     = "$AppUrl/"
    updatedAt  = (Get-Date).ToString("o")
} | ConvertTo-Json | Set-Content -Path $RuntimeStateFile -Encoding ASCII

# Clear sensitive env vars from parent launcher process quickly
$env:PGPASSWORD = $null
$env:DATABASE_URL = $null
$env:SESSION_SECRET = $null
$env:PATH = $OriginalPath

# 10. Wait cleanly until API, DB readiness, Socket.IO, and React frontend ALL pass real HTTP checks
$apiHealthy = $false
$dbConnected = $false
$socketReady = $false
$webReady = $false

for ($i = 0; $i -lt 40; $i++) {
    try {
        if (-not $apiHealthy) {
            $h = Invoke-RestMethod -Uri "$AppUrl/api/health" -TimeoutSec 2
            if ($h.status -eq "healthy") { $apiHealthy = $true }
        }
        if ($apiHealthy -and -not $dbConnected) {
            $r = Invoke-RestMethod -Uri "$AppUrl/api/ready" -TimeoutSec 2
            if ($r.status -eq "ready" -and $r.database -eq "connected") { $dbConnected = $true }
        }
        if ($dbConnected -and -not $socketReady) {
            $sio = Invoke-WebRequest -Uri "$AppUrl/socket.io/?EIO=4&transport=polling" -UseBasicParsing -TimeoutSec 2
            if ($sio.StatusCode -eq 200 -and $sio.Content -like '0{"sid":*') { $socketReady = $true }
        }
        if ($socketReady -and -not $webReady) {
            $w = Invoke-WebRequest -Uri "$AppUrl/" -UseBasicParsing -TimeoutSec 2
            if ($w.StatusCode -eq 200 -and $w.Content -match '<div id="root"') { $webReady = $true }
        }
        if ($apiHealthy -and $dbConnected -and $socketReady -and $webReady) { break }
    } catch {
        Start-Sleep -Milliseconds 400
    }
    Start-Sleep -Milliseconds 250
}

if (-not ($apiHealthy -and $dbConnected -and $socketReady -and $webReady)) {
    Write-StepLog "[FAIL] Express API / Database / Socket.IO / Frontend did not pass all startup checks." "Red" $LauncherLog
    Write-Host "  API Healthy: $apiHealthy | DB Connected: $dbConnected | Socket.IO: $socketReady | Frontend: $webReady" -ForegroundColor Yellow
    Write-Host "  Check logs in: $LogsDir" -ForegroundColor Yellow
    exit 1
}

Write-StepLog "[OK] Express API running" "Green" $LauncherLog
Write-StepLog "[OK] Database connected" "Green" $LauncherLog
Write-StepLog "[OK] Socket.IO ready" "Green" $LauncherLog
Write-StepLog "[OK] React frontend ready" "Green" $LauncherLog

# 11. Open browser only after all checks pass
if (-not $NoBrowser -and ($env:PORTABLE_NO_BROWSER -ne "1")) {
    Start-Process "$AppUrl/"
}

Write-Host ""
Write-Host "Application:" -ForegroundColor White
Write-Host "$AppUrl/" -ForegroundColor Cyan
Write-Host ""
Write-Host "Demo account (demonstration only):" -ForegroundColor White
Write-Host "Username: sneha" -ForegroundColor Cyan
Write-Host "Password: demo1234" -ForegroundColor Cyan
Write-Host ""
Write-Host "STATUS: READY" -ForegroundColor Green
Write-Host ""
function Start-DetachedNoWindowProcess {
    param(
        [string]$ExePath,
        [string]$ArgumentsLine,
        [string]$WorkingDir,
        [string]$StdOutLog,
        [string]$StdErrLog
    )

    if (-not ("PortableSilentLauncher" -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class PortableSilentLauncher {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFOEX {
        public STARTUPINFO StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_ATTRIBUTES {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public bool bInheritHandle;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateFileW(
        string lpFileName, uint dwDesiredAccess, uint dwShareMode,
        ref SECURITY_ATTRIBUTES lpSecurityAttributes, uint dwCreationDisposition,
        uint dwFlagsAndAttributes, IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(
        IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(
        IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute,
        IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern void DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessW(
        string lpApplicationName, string lpCommandLine,
        IntPtr lpProcessAttributes, IntPtr lpThreadAttributes,
        bool bInheritHandles, uint dwCreationFlags,
        IntPtr lpEnvironment, string lpCurrentDirectory,
        ref STARTUPINFOEX lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    public static int Start(string exe, string argsLine, string cwd, string outLog, string errLog) {
        var sa = new SECURITY_ATTRIBUTES {
            nLength = Marshal.SizeOf<SECURITY_ATTRIBUTES>(),
            bInheritHandle = true
        };
        const uint GENERIC_READ = 0x80000000;
        const uint FILE_APPEND_SYNCHRONIZE = 0x00100004;
        const uint SHARE_RW = 3;
        const uint OPEN_EXISTING = 3;
        const uint OPEN_ALWAYS = 4;
        const uint FILE_ATTRIBUTE_NORMAL = 0x80;

        IntPtr hNull = CreateFileW("NUL", GENERIC_READ, SHARE_RW, ref sa, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr hOut = CreateFileW(outLog, FILE_APPEND_SYNCHRONIZE, SHARE_RW, ref sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr hErr = CreateFileW(errLog, FILE_APPEND_SYNCHRONIZE, SHARE_RW, ref sa, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, IntPtr.Zero);
        IntPtr INVALID = new IntPtr(-1);
        if (hNull == INVALID || hOut == INVALID || hErr == INVALID) {
            int err = Marshal.GetLastWin32Error();
            if (hNull != INVALID) CloseHandle(hNull);
            if (hOut != INVALID) CloseHandle(hOut);
            if (hErr != INVALID) CloseHandle(hErr);
            throw new Exception("Failed to open log/nul handles (Win32 " + err + ")");
        }

        IntPtr lpSize = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref lpSize);
        IntPtr attrList = Marshal.AllocHGlobal(lpSize);
        IntPtr[] handles = new IntPtr[] { hNull, hOut, hErr };
        IntPtr pHandles = Marshal.AllocHGlobal(IntPtr.Size * handles.Length);
        bool attrInitialized = false;

        try {
            if (!InitializeProcThreadAttributeList(attrList, 1, 0, ref lpSize)) {
                throw new Exception("InitializeProcThreadAttributeList failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }
            attrInitialized = true;
            Marshal.Copy(handles, 0, pHandles, handles.Length);
            const int PROC_THREAD_ATTRIBUTE_HANDLE_LIST = 0x00020002;
            if (!UpdateProcThreadAttribute(
                attrList, 0, new IntPtr(PROC_THREAD_ATTRIBUTE_HANDLE_LIST),
                pHandles, new IntPtr(IntPtr.Size * handles.Length), IntPtr.Zero, IntPtr.Zero)) {
                throw new Exception("UpdateProcThreadAttribute failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }

            var siEx = new STARTUPINFOEX();
            siEx.StartupInfo.cb = Marshal.SizeOf<STARTUPINFOEX>();
            siEx.StartupInfo.dwFlags = 0x00000101; // STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES
            siEx.StartupInfo.wShowWindow = 0; // SW_HIDE
            siEx.StartupInfo.hStdInput = hNull;
            siEx.StartupInfo.hStdOutput = hOut;
            siEx.StartupInfo.hStdError = hErr;
            siEx.lpAttributeList = attrList;

            // CREATE_NO_WINDOW (0x08000000) keeps one headless console shared across postgres --forkchild
            // without triggering Windows Terminal / OpenConsole windows, while CREATE_NEW_PROCESS_GROUP
            // decouples Ctrl+C and EXTENDED_STARTUPINFO_PRESENT isolates inherited handles.
            const uint CREATE_NO_WINDOW = 0x08000000;
            const uint CREATE_NEW_PROCESS_GROUP = 0x00000200;
            const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
            uint flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP | EXTENDED_STARTUPINFO_PRESENT;

            string cmdLine = string.IsNullOrEmpty(argsLine)
                ? ("\"" + exe + "\"")
                : ("\"" + exe + "\" " + argsLine);

            PROCESS_INFORMATION pi;
            if (!CreateProcessW(exe, cmdLine, IntPtr.Zero, IntPtr.Zero, true, flags, IntPtr.Zero, cwd, ref siEx, out pi)) {
                throw new Exception("CreateProcessW failed (Win32 " + Marshal.GetLastWin32Error() + ")");
            }
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);
            return pi.dwProcessId;
        } finally {
            if (attrInitialized) DeleteProcThreadAttributeList(attrList);
            Marshal.FreeHGlobal(attrList);
            Marshal.FreeHGlobal(pHandles);
            CloseHandle(hNull);
            CloseHandle(hOut);
            CloseHandle(hErr);
        }
    }
}
"@
    }

    return [PortableSilentLauncher]::Start($ExePath, $ArgumentsLine, $WorkingDir, $StdOutLog, $StdErrLog)
}

Write-Host "=========================================" -ForegroundColor Cyan
exit 0
