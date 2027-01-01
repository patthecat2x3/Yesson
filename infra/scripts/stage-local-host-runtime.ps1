<#
.SYNOPSIS
  Stages the offline Local-Host runtime (compiled yesson-server, web-dist, optional portable
  Node.js and portable PostgreSQL 17 + pgvector binaries) into:
    apps/desktop/src-tauri/resources/local-host/

.DESCRIPTION
  This directory is gitignored so large OS-specific binaries stay out of Git.
  At runtime, Yesson Desktop's `host_manager.rs` resolves `resources/local-host/` FIRST
  (before OS install directories) while preserving strict canonical allowlist validation.

.PARAMETER PostgresDir
  Optional path to a portable PostgreSQL 17 + pgvector root directory (containing `bin/postgres.exe`,
  `bin/pg_ctl.exe`, `bin/initdb.exe`, and `share/extension/vector.control`).

.PARAMETER NodeExePath
  Optional path to a portable `node.exe` binary. Defaults to `(Get-Command node).Source` when
  `-IncludeNode` is passed.

.PARAMETER IncludeNode
  Copy portable `node.exe` into `resources/local-host/node/node.exe`.

.PARAMETER SkipBuild
  Skip running `pnpm --filter @yesson/server build` and `pnpm --filter @yesson/web build`.

.PARAMETER CheckOnly
  Inspect the current staged runtime without modifying files.
#>
[CmdletBinding()]
param(
  [string]$PostgresDir = '',
  [string]$NodeExePath = '',
  [switch]$IncludeNode,
  [switch]$SkipBuild,
  [switch]$CheckOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$StageRoot = Join-Path $RepoRoot 'apps\desktop\src-tauri\resources\local-host'
$StagePostgres = Join-Path $StageRoot 'postgres'
$StageServer = Join-Path $StageRoot 'server'
$StageNode = Join-Path $StageRoot 'node'
$StageWebDist = Join-Path $StageRoot 'web-dist'

function Get-StageStatus {
  $pgExe = Join-Path $StagePostgres 'bin\postgres.exe'
  $pgCtl = Join-Path $StagePostgres 'bin\pg_ctl.exe'
  $initDb = Join-Path $StagePostgres 'bin\initdb.exe'
  $pgVector = Join-Path $StagePostgres 'share\extension\vector.control'
  $serverEntry = Join-Path $StageServer 'dist\index.js'
  $serverExe = Join-Path $StageServer 'yesson-server.exe'
  $nodeExe = Join-Path $StageNode 'node.exe'
  $webIndex = Join-Path $StageWebDist 'index.html'

  [pscustomobject]@{
    StageRoot        = $StageRoot
    PostgresBinReady = (Test-Path -LiteralPath $pgExe) -and (Test-Path -LiteralPath $pgCtl) -and (Test-Path -LiteralPath $initDb)
    PgVectorBundled  = (Test-Path -LiteralPath $pgVector)
    ServerReady      = (Test-Path -LiteralPath $serverExe) -or ((Test-Path -LiteralPath $serverEntry) -and (Test-Path -LiteralPath $nodeExe))
    WebDistReady     = (Test-Path -LiteralPath $webIndex)
  }
}

if ($CheckOnly) {
  $status = Get-StageStatus
  Write-Host "[stage-local-host] StageRoot: $($status.StageRoot)"
  Write-Host "  PostgresBinReady : $($status.PostgresBinReady)"
  Write-Host "  PgVectorBundled  : $($status.PgVectorBundled)"
  Write-Host "  ServerReady      : $($status.ServerReady)"
  Write-Host "  WebDistReady     : $($status.WebDistReady)"
  exit 0
}

if (-not $SkipBuild) {
  Write-Host '[stage-local-host] Building @yesson/contracts, @yesson/server, and @yesson/web...'
  Push-Location $RepoRoot
  try {
    & pnpm --filter @yesson/contracts build
    if ($LASTEXITCODE -ne 0) { throw 'Failed to build @yesson/contracts' }
    & pnpm --filter @yesson/server build
    if ($LASTEXITCODE -ne 0) { throw 'Failed to build @yesson/server' }
    & pnpm --filter @yesson/web build
    if ($LASTEXITCODE -ne 0) { throw 'Failed to build @yesson/web' }
  } finally {
    Pop-Location
  }
}

New-Item -ItemType Directory -Force -Path $StageRoot, $StageServer, $StageWebDist | Out-Null

# 1. Stage compiled server dist + package manifest
$ServerDistSrc = Join-Path $RepoRoot 'apps\server\dist'
if (Test-Path -LiteralPath $ServerDistSrc) {
  $DestDist = Join-Path $StageServer 'dist'
  if (Test-Path -LiteralPath $DestDist) {
    Remove-Item -LiteralPath $DestDist -Recurse -Force
  }
  Copy-Item -LiteralPath $ServerDistSrc -Destination $DestDist -Recurse -Force
  Copy-Item -LiteralPath (Join-Path $RepoRoot 'apps\server\package.json') -Destination (Join-Path $StageServer 'package.json') -Force
  Write-Host "[stage-local-host] Staged server dist -> $DestDist"
} else {
  Write-Warning "Server dist directory not found at $ServerDistSrc"
}

# 2. Stage compiled web-dist
$WebDistSrc = Join-Path $RepoRoot 'apps\web\dist'
if (Test-Path -LiteralPath $WebDistSrc) {
  if (Test-Path -LiteralPath $StageWebDist) {
    Remove-Item -LiteralPath $StageWebDist -Recurse -Force
  }
  Copy-Item -LiteralPath $WebDistSrc -Destination $StageWebDist -Recurse -Force
  Write-Host "[stage-local-host] Staged web-dist -> $StageWebDist"
}

# 3. Optional portable node.exe
if ($IncludeNode -or -not [string]::IsNullOrWhiteSpace($NodeExePath)) {
  $ResolvedNode = if (-not [string]::IsNullOrWhiteSpace($NodeExePath)) {
    $NodeExePath
  } else {
    (Get-Command node -ErrorAction Stop).Source
  }
  if (-not (Test-Path -LiteralPath $ResolvedNode)) {
    throw "Node executable not found at $ResolvedNode"
  }
  New-Item -ItemType Directory -Force -Path $StageNode | Out-Null
  Copy-Item -LiteralPath $ResolvedNode -Destination (Join-Path $StageNode 'node.exe') -Force
  Write-Host "[stage-local-host] Staged node.exe -> $StageNode\node.exe"
}

# 4. Optional portable PostgreSQL 17 + pgvector directory
if (-not [string]::IsNullOrWhiteSpace($PostgresDir)) {
  if (-not (Test-Path -LiteralPath $PostgresDir)) {
    throw "PostgreSQL directory not found at $PostgresDir"
  }
  if (Test-Path -LiteralPath $StagePostgres) {
    Remove-Item -LiteralPath $StagePostgres -Recurse -Force
  }
  Copy-Item -LiteralPath $PostgresDir -Destination $StagePostgres -Recurse -Force
  Write-Host "[stage-local-host] Staged PostgreSQL 17 runtime -> $StagePostgres"
}

$finalStatus = Get-StageStatus
Write-Host "[stage-local-host] Staging complete:"
Write-Host "  PostgresBinReady : $($finalStatus.PostgresBinReady)"
Write-Host "  PgVectorBundled  : $($finalStatus.PgVectorBundled)"
Write-Host "  ServerReady      : $($finalStatus.ServerReady)"
Write-Host "  WebDistReady     : $($finalStatus.WebDistReady)"
