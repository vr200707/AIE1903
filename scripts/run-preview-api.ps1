# Run the portal with a private workspace, created automatically on first use.
param(
    [ValidateRange(1,65535)][int]$Port = 8003,
    [string]$FrontendOrigin = 'http://127.0.0.1:3003'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$preview = Join-Path $root '.cache/three-role-preview'
$python = Join-Path $root '.venv/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    throw 'Install Python dependencies in .venv first. See docs/fresh-install.md.'
}
if ($env:DEEPSEEK_API_KEY -eq 'preview-local-only' -or $env:DEEPSEEK_BASE_URL -match '^https?://(127\.0\.0\.1|localhost):1(/|$)') {
    throw 'Offline test overrides are active. Start in a fresh shell to use the configured profile service.'
}
$env:PORTAL_DATA_DIR = Join-Path $preview 'portal'
$env:SEMINAR_DATA_DIR = Join-Path $preview 'seminars'
$env:INTERVIEW_DATA_DIR = Join-Path $preview 'interviews'
$env:WORKFLOW_DATA_DIR = Join-Path $preview 'workflow'
$env:WORKFLOW_MAIL_OUTBOX_DIR = Join-Path $env:WORKFLOW_DATA_DIR 'outbox'
$env:PORTAL_FRONTEND_BASE_URL = $FrontendOrigin
$env:WORKFLOW_FRONTEND_BASE_URL = $env:PORTAL_FRONTEND_BASE_URL
$env:WORKFLOW_REPORT_MODE = 'offline'
Push-Location -LiteralPath $root
try {
    & $python -m uvicorn app.api:app --host 127.0.0.1 --port $Port
    $exitCode = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $exitCode
