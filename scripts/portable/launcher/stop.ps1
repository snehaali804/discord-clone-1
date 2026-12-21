<#
.SYNOPSIS
    Safely stop ONLY the portable Discord Clone Node.js and PostgreSQL processes.
    Preserves all PostgreSQL database files and uploaded attachments.
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$PortableRoot
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path $PortableRoot).Path
$PidsDir = Join-Path $Root "data\pids"
$PgDataDir = Join-Path $Root "data\postgres"
$PgBin = Join-Path $Root "runtime\postgresql\bin"
$PgCtlExe = Join-Path $PgBin "pg_ctl.exe"
$NodeExe = Join-Path $Root "runtime\node\node.exe"
$PostgresExe = Join-Path $PgBin "postgres.exe"

$NodePidFile = Join-Path $PidsDir "node.pid"
$PgPidFile = Join-Path $PidsDir "postgres.pid"
$RuntimeStateFile = Join-Path $PidsDir "runtime-state.json"

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "     STOPPING DISCORD CLONE PORTABLE" -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan

# 1. Stop tracked Node.js process ONLY (verified executable path matches bundled runtime)
if (Test-Path $NodePidFile) {
    try {
        $meta = Get-Content $NodePidFile -Raw | ConvertFrom-Json
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($meta.pid)" -ErrorAction SilentlyContinue
        if ($proc -and $proc.ExecutablePath -and ($proc.ExecutablePath.ToLowerInvariant() -eq $NodeExe.ToLowerInvariant())) {
            Stop-Process -Id ([int]$meta.pid) -Force -ErrorAction SilentlyContinue
            Write-Host "[OK] Stopped portable Node.js server (PID $($meta.pid))." -ForegroundColor Green
        } else {
            Write-Host "[OK] Portable Node.js server already stopped." -ForegroundColor Gray
        }
    } catch {
        Write-Host "[WARN] Could not inspect Node PID metadata cleanly: $_" -ForegroundColor Yellow
    }
    Remove-Item -Path $NodePidFile -Force -ErrorAction SilentlyContinue
} else {
    Write-Host "[OK] No active portable Node.js PID file." -ForegroundColor Gray
}

# 2. Gracefully shut down tracked PostgreSQL cluster cleanly (preserving data/postgres)
$PgStopped = $false
if ((Test-Path $PgCtlExe) -and (Test-Path (Join-Path $PgDataDir "postmaster.pid"))) {
    $env:PATH = "$PgBin;$env:SystemRoot\System32;$env:SystemRoot"
    try {
        & $PgCtlExe -D $PgDataDir stop -m fast | Out-Null
        if ($LASTEXITCODE -eq 0) {
            Write-Host "[OK] Shut down bundled PostgreSQL cluster cleanly (data preserved)." -ForegroundColor Green
            $PgStopped = $true
        }
    } catch {
        Write-Host "[WARN] pg_ctl stop reported an issue: $_" -ForegroundColor Yellow
    }
}

if (-not $PgStopped -and (Test-Path $PgPidFile)) {
    try {
        $pgMeta = Get-Content $PgPidFile -Raw | ConvertFrom-Json
        $pgProc = Get-CimInstance Win32_Process -Filter "ProcessId = $($pgMeta.pid)" -ErrorAction SilentlyContinue
        if ($pgProc -and $pgProc.ExecutablePath -and ($pgProc.ExecutablePath.ToLowerInvariant() -eq $PostgresExe.ToLowerInvariant())) {
            Stop-Process -Id ([int]$pgMeta.pid) -Force -ErrorAction SilentlyContinue
            Write-Host "[OK] Stopped portable PostgreSQL process (PID $($pgMeta.pid))." -ForegroundColor Green
        } else {
            Write-Host "[OK] Portable PostgreSQL already stopped." -ForegroundColor Gray
        }
    } catch {}
}

Remove-Item -Path $PgPidFile -Force -ErrorAction SilentlyContinue
Remove-Item -Path $RuntimeStateFile -Force -ErrorAction SilentlyContinue

Write-Host "[OK] Persistent user data preserved under: $(Join-Path $Root 'data')" -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
exit 0
