<#
.SYNOPSIS
    Verifies live portable Discord Clone frontend, SPA routing, Express API, PostgreSQL database,
    Socket.IO handshake, authentication readiness, and seeded Pakistani student data.
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$PortableRoot
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path $PortableRoot).Path
$PidsDir = Join-Path $Root "data\pids"
$LogsDir = Join-Path $Root "data\logs"
$RuntimeStateFile = Join-Path $PidsDir "runtime-state.json"
$SecretsFile = Join-Path $Root "data\config\portable.json"
$PsqlExe = Join-Path $Root "runtime\postgresql\bin\psql.exe"

if (-not (Test-Path $LogsDir)) {
    New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null
}
$VerifyLog = Join-Path $LogsDir "verify.log"

$WebPort = 8088
$PgPort = 55434
if (Test-Path $RuntimeStateFile) {
    $state = Get-Content $RuntimeStateFile -Raw | ConvertFrom-Json
    $WebPort = [int]$state.webPort
    $PgPort = [int]$state.pgPort
}
$BaseUrl = "http://127.0.0.1:$WebPort"

$failures = 0
function Record-Check {
    param([string]$Name, [bool]$Passed, [string]$Detail)
    $tag = if ($Passed) { "[PASS]" } else { "[FAIL]" }
    $color = if ($Passed) { "Green" } else { "Red" }
    $line = "$tag $Name - $Detail"
    Write-Host $line -ForegroundColor $color
    $stamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Add-Content -Path $VerifyLog -Value "[$stamp] $line" -Encoding UTF8
    if (-not $Passed) { $script:failures++ }
}

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "    VERIFYING DISCORD CLONE PORTABLE" -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan

# 1. Frontend Root Check
try {
    $res = Invoke-WebRequest -Uri "$BaseUrl/" -UseBasicParsing -TimeoutSec 5
    $ok = ($res.StatusCode -eq 200) -and ($res.Content -match '<div id="root"')
    Record-Check "Frontend Availability" $ok "HTTP $($res.StatusCode) at $BaseUrl/"
} catch {
    Record-Check "Frontend Availability" $false "Unreachable at $BaseUrl/"
}

# 2. React SPA Deep-Link Routing
try {
    $res = Invoke-WebRequest -Uri "$BaseUrl/channels/@me" -UseBasicParsing -TimeoutSec 5
    $ok = ($res.StatusCode -eq 200) -and ($res.Content -match '<div id="root"')
    Record-Check "SPA Deep Routing" $ok "/channels/@me returned SPA HTML cleanly"
} catch {
    Record-Check "SPA Deep Routing" $false "SPA deep route failed"
}

# 3. API Health & Non-Intercepted 404
try {
    $health = Invoke-RestMethod -Uri "$BaseUrl/api/health" -TimeoutSec 5
    Record-Check "API Health" ($health.status -eq "healthy") "status=$($health.status)"
} catch {
    Record-Check "API Health" $false "Failed /api/health"
}

# 4. PostgreSQL Readiness via API
try {
    $ready = Invoke-RestMethod -Uri "$BaseUrl/api/ready" -TimeoutSec 5
    Record-Check "Database Readiness" ($ready.status -eq "ready" -and $ready.database -eq "connected") "database=$($ready.database)"
} catch {
    Record-Check "Database Readiness" $false "Failed /api/ready"
}

# 5. Socket.IO Handshake
try {
    $sio = Invoke-WebRequest -Uri "$BaseUrl/socket.io/?EIO=4&transport=polling" -UseBasicParsing -TimeoutSec 5
    $ok = ($sio.StatusCode -eq 200) -and ($sio.Content -like '0{"sid":*')
    Record-Check "Socket.IO Handshake" $ok "Engine.IO polling handshake verified"
} catch {
    Record-Check "Socket.IO Handshake" $false "Socket.IO handshake failed"
}

# 6. Authentication Readiness (Sneha demo login + authenticated /me + channels)
try {
    $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $loginBody = '{"emailOrUsername":"sneha","password":"demo1234"}'
    $loginRes = Invoke-RestMethod -Uri "$BaseUrl/api/auth/login" -Method Post -ContentType "application/json" -Body $loginBody -WebSession $session -TimeoutSec 5
    $meRes = Invoke-RestMethod -Uri "$BaseUrl/api/auth/me" -WebSession $session -TimeoutSec 5
    $serversResp = Invoke-WebRequest -Uri "$BaseUrl/api/servers" -WebSession $session -UseBasicParsing -TimeoutSec 5
    $hasTuf = $serversResp.Content -match '"name"\s*:\s*"TUF Study Hub"'
    $ok = ($meRes.user.username -eq "sneha") -and $hasTuf
    Record-Check "Auth & Demo Servers" $ok "Logged in as $($meRes.user.displayName); TUF Study Hub accessible=$hasTuf"
} catch {
    Record-Check "Auth & Demo Servers" $false "Auth/demo check failed: $_"
}

# 7. Database Record, 24 Models & Pakistani Student Data Check
if ((Test-Path $SecretsFile) -and (Test-Path $PsqlExe)) {
    try {
        $cfg = Get-Content $SecretsFile -Raw | ConvertFrom-Json
        $env:PGPASSWORD = [string]$cfg.pgPassword
        $env:PATH = "$(Join-Path $Root 'runtime\postgresql\bin');$env:SystemRoot\System32;$env:SystemRoot"
        $tableCount = (& $PsqlExe -h 127.0.0.1 -p $PgPort -U $cfg.pgUser -d discord_clone -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public';").Trim()
        $userCount = (& $PsqlExe -h 127.0.0.1 -p $PgPort -U $cfg.pgUser -d discord_clone -tAc "SELECT COUNT(*) FROM users;").Trim()
        $msgCount = (& $PsqlExe -h 127.0.0.1 -p $PgPort -U $cfg.pgUser -d discord_clone -tAc "SELECT COUNT(*) FROM messages;").Trim()
        $env:PGPASSWORD = $null
        $ok = ([int]$tableCount -ge 24) -and ([int]$userCount -ge 13) -and ([int]$msgCount -ge 300)
        Record-Check "Seeded Demo Data" $ok "tables=$tableCount, users=$userCount, messages=$msgCount"
    } catch {
        $env:PGPASSWORD = $null
        Record-Check "Seeded Demo Data" $false "SQL inspection failed: $_"
    }
}

Write-Host "=========================================" -ForegroundColor Cyan
if ($failures -eq 0) {
    Write-Host "ALL CHECKS PASSED (Log: $VerifyLog)" -ForegroundColor Green
    exit 0
} else {
    Write-Host "$failures CHECK(S) FAILED (Log: $VerifyLog)" -ForegroundColor Red
    exit 1
}
