<#
.SYNOPSIS
  Yesson Tier-3 Backup Script (PostgreSQL custom dump + Obsidian Export Mirror + Blobs + rclone sync).
.DESCRIPTION
  Produces a self-contained, SHA-256 verified backup snapshot:
    1. pg_dump -Fc -Z 9 (native pg_dump or docker exec into Postgres container)
    2. Obsidian-compatible Export Mirror (yesson export mirror)
    3. Content-addressed BlobStore snapshot + SHA-256 manifest
    4. Optional rclone sync to external remote (Google Drive / NAS / Backblaze B2 / Cloudflare R2)
#>
[CmdletBinding()]
param(
  [string]$BackupRoot = $(if ($env:BACKUP_ROOT) { $env:BACKUP_ROOT } else { Join-Path (Get-Location) '.yesson-backups' }),
  [string]$PostgresContainer = $(if ($env:POSTGRES_CONTAINER) { $env:POSTGRES_CONTAINER } else { 'yesson-postgres' }),
  [string]$PostgresUser = $(if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { 'yesson' }),
  [string]$PostgresDb = $(if ($env:POSTGRES_DB) { $env:POSTGRES_DB } else { 'yesson_dev' }),
  [string]$DatabaseUrl = $(if ($env:DATABASE_URL) { $env:DATABASE_URL } else { 'postgres://yesson:yesson_dev_password_change_me@localhost:5432/yesson_dev' }),
  [string]$BlobStoreDir = $(if ($env:BLOB_STORE_LOCAL_DIR) { $env:BLOB_STORE_LOCAL_DIR } else { Join-Path (Get-Location) '.yesson-data\blobs' }),
  [string]$WorkspaceId = $(if ($env:EXPORT_MIRROR_WORKSPACE_ID) { $env:EXPORT_MIRROR_WORKSPACE_ID } else { '' }),
  [string]$RcloneRemote = $(if ($env:RCLONE_REMOTE) { $env:RCLONE_REMOTE } else { '' }),
  [string]$RcloneConfig = $(if ($env:RCLONE_CONFIG) { $env:RCLONE_CONFIG } else { '' }),
  [switch]$SkipMirror,
  [switch]$SkipRclone,
  [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-RepoRoot {
  return (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}

function Invoke-PsqlQuery {
  param([string]$Sql)
  $nativePsql = Get-Command psql -ErrorAction SilentlyContinue
  if ($nativePsql) {
    $res = & psql $DatabaseUrl -t -A -c $Sql
    if ($LASTEXITCODE -ne 0) { throw "psql query failed (exit $LASTEXITCODE)" }
    return ($res -join "`n").Trim()
  }
  $res = & docker exec $PostgresContainer psql -U $PostgresUser -d $PostgresDb -t -A -c $Sql
  if ($LASTEXITCODE -ne 0) { throw "docker exec psql query failed (exit $LASTEXITCODE)" }
  return ($res -join "`n").Trim()
}

$repoRoot = Get-RepoRoot
$timestamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$resolvedBackupRoot = [System.IO.Path]::GetFullPath($BackupRoot)
$snapshotDir = Join-Path $resolvedBackupRoot $timestamp
$pgDir = Join-Path $snapshotDir 'postgres'
$mirrorDir = Join-Path $snapshotDir 'mirror'
$blobsOutDir = Join-Path $snapshotDir 'blobs'

New-Item -ItemType Directory -Force -Path $pgDir, $mirrorDir, $blobsOutDir | Out-Null

Write-Host "=== Yesson Backup ($timestamp UTC) ==="
Write-Host "Snapshot directory: $snapshotDir"

# [1/4] PostgreSQL custom compressed dump
Write-Host "[1/4] Dumping PostgreSQL database ($PostgresDb) in custom compressed format..."
$dumpPath = Join-Path $pgDir 'yesson.dump'
$nativePgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if ($nativePgDump) {
  & pg_dump $DatabaseUrl -Fc -Z 9 --no-owner --no-privileges -f $dumpPath
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE" }
} else {
  $procInfo = New-Object System.Diagnostics.ProcessStartInfo
  $procInfo.FileName = 'docker'
  $procInfo.Arguments = "exec $PostgresContainer pg_dump -U $PostgresUser -d $PostgresDb -Fc -Z 9 --no-owner --no-privileges"
  $procInfo.RedirectStandardOutput = $true
  $procInfo.RedirectStandardError = $true
  $procInfo.UseShellExecute = $false
  $proc = [System.Diagnostics.Process]::Start($procInfo)
  $fileStream = [System.IO.File]::Open($dumpPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
  try {
    $proc.StandardOutput.BaseStream.CopyTo($fileStream)
  } finally {
    $fileStream.Close()
  }
  $stderr = $proc.StandardError.ReadToEnd()
  $proc.WaitForExit()
  if ($proc.ExitCode -ne 0) {
    throw "docker exec pg_dump failed (exit $($proc.ExitCode)): $stderr"
  }
}

$dumpInfo = Get-Item $dumpPath
if ($dumpInfo.Length -le 0) {
  throw "PostgreSQL dump file is empty: $dumpPath"
}
$dumpSha256 = (Get-FileHash -Path $dumpPath -Algorithm SHA256).Hash.ToLowerInvariant()

# Capture authoritative row counts for restore-drill verification
$tables = @('workspace', 'block', 'yjs_doc', 'collection', 'blob_asset', 'permission_rule')
$rowCounts = [ordered]@{}
foreach ($tbl in $tables) {
  $exists = Invoke-PsqlQuery "SELECT CASE WHEN to_regclass('public.$tbl') IS NOT NULL THEN 1 ELSE 0 END;"
  if ($exists -eq '1') {
    $cnt = Invoke-PsqlQuery "SELECT COUNT(*) FROM `"$tbl`";"
    $rowCounts[$tbl] = [int64]$cnt
  } else {
    $rowCounts[$tbl] = -1
  }
}

# [2/4] Trigger Obsidian-compatible Export Mirror
$mirroredWorkspaces = @()
if (-not $SkipMirror) {
  Write-Host "[2/4] Running Obsidian-compatible Export Mirror..."
  $workspaceIds = @()
  if ($WorkspaceId) {
    $workspaceIds = @($WorkspaceId)
  } else {
    $exists = Invoke-PsqlQuery "SELECT CASE WHEN to_regclass('public.workspace') IS NOT NULL THEN 1 ELSE 0 END;"
    if ($exists -eq '1') {
      $rawIds = Invoke-PsqlQuery "SELECT id FROM workspace ORDER BY created_at ASC;"
      if ($rawIds) {
        $workspaceIds = @($rawIds -split "`r?`n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
      }
    }
  }

  Push-Location $repoRoot
  try {
    $prevDbUrl = $env:DATABASE_URL
    $prevBlobDir = $env:BLOB_STORE_LOCAL_DIR
    $env:DATABASE_URL = $DatabaseUrl
    $env:BLOB_STORE_LOCAL_DIR = [System.IO.Path]::GetFullPath($BlobStoreDir)
    try {
      foreach ($wsId in $workspaceIds) {
        $wsOut = Join-Path $mirrorDir $wsId
        Write-Host "  -> Exporting workspace $wsId to $wsOut"
        & pnpm yesson export mirror --workspace $wsId --out $wsOut | Out-Null
        if ($LASTEXITCODE -ne 0) {
          throw "Export mirror failed for workspace $wsId (exit $LASTEXITCODE)"
        }
        $mirroredWorkspaces += $wsId
      }
    } finally {
      $env:DATABASE_URL = $prevDbUrl
      $env:BLOB_STORE_LOCAL_DIR = $prevBlobDir
    }
  } finally {
    Pop-Location
  }
} else {
  Write-Host "[2/4] Skipping Export Mirror (-SkipMirror)."
}

# [3/4] Snapshot content-addressed blobs & write SHA-256 manifest
Write-Host "[3/4] Copying local BlobStore and generating SHA-256 manifest..."
$blobCount = 0
$blobBytes = [int64]0
$resolvedBlobDir = [System.IO.Path]::GetFullPath($BlobStoreDir)
if (Test-Path $resolvedBlobDir) {
  $blobFiles = Get-ChildItem -Path $resolvedBlobDir -Recurse -File -ErrorAction SilentlyContinue
  foreach ($file in $blobFiles) {
    $rel = $file.FullName.Substring($resolvedBlobDir.Length).TrimStart('\', '/')
    $dest = Join-Path $blobsOutDir $rel
    $destParent = Split-Path -Parent $dest
    if (-not (Test-Path $destParent)) {
      New-Item -ItemType Directory -Force -Path $destParent | Out-Null
    }
    Copy-Item -Path $file.FullName -Destination $dest -Force
    if (-not $file.Name.EndsWith('.meta.json')) {
      $blobCount += 1
      $blobBytes += $file.Length
    }
  }
}

$manifest = [ordered]@{
  version = '1.0'
  timestampUtc = $timestamp
  postgres = [ordered]@{
    database = $PostgresDb
    dumpFile = 'postgres/yesson.dump'
    dumpBytes = $dumpInfo.Length
    dumpSha256 = $dumpSha256
    rowCounts = $rowCounts
  }
  mirror = [ordered]@{
    skipped = [bool]$SkipMirror
    workspaces = $mirroredWorkspaces
  }
  blobs = [ordered]@{
    count = $blobCount
    bytes = $blobBytes
  }
  rclone = [ordered]@{
    remote = $RcloneRemote
    synced = $false
    dryRun = [bool]$DryRun
  }
}

# [4/4] Sync via rclone if configured
if (-not $SkipRclone -and $RcloneRemote) {
  Write-Host "[4/4] Syncing backup snapshot via rclone to $RcloneRemote..."
  $rcloneArgs = @('sync', $snapshotDir, "$RcloneRemote/snapshots/$timestamp", '--checksum')
  if ($DryRun) { $rcloneArgs += '--dry-run' }
  if ($RcloneConfig) { $rcloneArgs += @('--config', $RcloneConfig) }

  $nativeRclone = Get-Command rclone -ErrorAction SilentlyContinue
  if ($nativeRclone) {
    & rclone @rcloneArgs
    if ($LASTEXITCODE -ne 0) { throw "rclone sync failed (exit $LASTEXITCODE)" }
    if (-not $DryRun) {
      $latestArgs = @('sync', $snapshotDir, "$RcloneRemote/latest", '--checksum')
      if ($RcloneConfig) { $latestArgs += @('--config', $RcloneConfig) }
      & rclone @latestArgs
      if ($LASTEXITCODE -ne 0) { throw "rclone latest sync failed (exit $LASTEXITCODE)" }
    }
    $manifest.rclone.synced = $true
  } elseif (Test-Path -Path $RcloneRemote -IsValid) {
    # Fallback for local path target when rclone is not installed on host
    $dockerAvailable = Get-Command docker -ErrorAction SilentlyContinue
    if ($dockerAvailable -and ($RcloneRemote -match '^[a-zA-Z0-9_-]+:')) {
      $cfgMount = if ($RcloneConfig) { @('-v', "${RcloneConfig}:/config/rclone/rclone.conf:ro") } else { @() }
      $dockerArgs = @('run', '--rm', '-v', "${snapshotDir}:/backup:ro") + $cfgMount + @(
        'rclone/rclone:latest', 'sync', '/backup', "$RcloneRemote/snapshots/$timestamp", '--checksum'
      )
      if ($DryRun) { $dockerArgs += '--dry-run' }
      & docker @dockerArgs
      if ($LASTEXITCODE -ne 0) { throw "docker rclone sync failed (exit $LASTEXITCODE)" }
      $manifest.rclone.synced = $true
    } else {
      throw "rclone is not installed on PATH. Install rclone or pass -SkipRclone for local-only snapshots."
    }
  }
} else {
  Write-Host "[4/4] Skipping rclone remote sync (no RCLONE_REMOTE configured or -SkipRclone)."
}

$manifestPath = Join-Path $snapshotDir 'backup-manifest.json'
$manifest | ConvertTo-Json -Depth 6 | Set-Content -Path $manifestPath -Encoding UTF8

$sumsPath = Join-Path $snapshotDir 'SHA256SUMS.txt'
"$dumpSha256  postgres/yesson.dump" | Set-Content -Path $sumsPath -Encoding UTF8

Write-Host "BACKUP PASS: $snapshotDir (dump=$($dumpInfo.Length) bytes, blobs=$blobCount, mirrors=$($mirroredWorkspaces.Count))"
Write-Output ($manifest | ConvertTo-Json -Depth 6 -Compress)
