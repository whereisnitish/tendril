# Tendril setup for Windows (macOS / Linux: use setup.sh).
#
#   .\setup.ps1            create infrastructure\.env with fresh secrets, then build and start
#   .\setup.ps1 -NoStart   only create infrastructure\.env
#
# An existing infrastructure\.env is never overwritten.
param([switch]$NoStart)
$ErrorActionPreference = "Stop"

Set-Location (Join-Path $PSScriptRoot "infrastructure")

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error "Docker Desktop is required: https://docs.docker.com/desktop/setup/install/windows-install/"
}
docker compose version *> $null
if ($LASTEXITCODE -ne 0) { Write-Error "Docker Compose v2 is required (the 'docker compose' command)." }

# URL-safe base64 of N random bytes (Fernet keys keep their '=' padding).
function New-RandomB64([int]$Bytes) {
    $buf = New-Object byte[] $Bytes
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
    return [Convert]::ToBase64String($buf).Replace('+', '-').Replace('/', '_')
}

if (Test-Path .env) {
    Write-Host "infrastructure\.env already exists; keeping it."
} else {
    $values = @{
        "POSTGRES_PASSWORD"          = (New-RandomB64 24).TrimEnd('=')
        "JWT_SECRET"                 = (New-RandomB64 48).TrimEnd('=')
        "CREDENTIAL_ENCRYPTION_KEYS" = (New-RandomB64 32)
    }
    $lines = Get-Content .env.example | ForEach-Object {
        $name = ($_ -split '=', 2)[0]
        if ($values.ContainsKey($name)) { "$name=$($values[$name])" } else { $_ }
    }
    # UTF-8 without BOM and LF endings, so Docker Compose reads it cleanly.
    [System.IO.File]::WriteAllText((Join-Path (Get-Location) ".env"), (($lines -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
    Write-Host "Created infrastructure\.env with generated secrets."
}

if ($NoStart) {
    Write-Host "Next: cd infrastructure; docker compose up -d --build"
    exit 0
}

Write-Host "Building and starting Tendril (the first build takes several minutes)..."
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$webPort = ((Get-Content .env | Where-Object { $_ -match '^WEB_PORT=' }) -split '=', 2)[1]
if (-not $webPort) { $webPort = "3000" }
Write-Host ""
Write-Host "Tendril is starting. Open http://localhost:$webPort and create an account."
Write-Host "Status: cd infrastructure; docker compose ps"
