<#
.SYNOPSIS
  Yesson Clean-Container Disaster Recovery Restore Drill.
.DESCRIPTION
  Spins up a clean ephemeral PostgreSQL 17 container, restores a Yesson backup snapshot,
  verifies dump SHA-256, database row counts, content-addressed blob SHA-256 integrity,
  and boots a clean Yesson server check against the restored DB + BlobStore, reporting PASS/FAIL.
#>
[CmdletBinding()]
param(
  [string]$BackupDir = '',
  [string]$BackupRoot = $(if ($env:BACKUP_ROOT) { $env:BACKUP_ROOT } else { Join-Path (Get-Location) '.yesson-backups' }),
  [string]$PostgresImage = $(if ($env:POSTGRES_IMAGE) { $env:POSTGRES_IMAGE } else { 'postgres:17-alpine' }),
  [int]$DrillPort = $(if ($env:DRILL_POSTGRES_PORT) { [int]$env:DRILL_POSTGRES_PORT } else { 55432 }),
  [switch]$KeepContainer
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-RepoRoot {
  return (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
}

$repoRoot = Get-RepoRoot

if (-not $BackupDir) {
  $resolvedRoot = [System.IO.Path]::GetFullPath($BackupRoot)
  if (-not (Test-Path $resolvedRoot)) {
    throw "BackupRoot does not exist: $resolvedRoot. Run infra/scripts/backup.ps1 first or pass -BackupDir."
  }
  $latest = Get-ChildItem -Path $resolvedRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $latest) {
    throw "No backup snapshots found under $resolvedRoot."
  }
  $BackupDir = $latest.FullName
}

$snapshotDir = [System.IO.Path]::GetFullPath($BackupDir)
$manifestPath = Join-Path $snapshotDir 'backup-manifest.json'
$dumpPath = Join-Path $snapshotDir 'postgres\yesson.dump'
$blobsDir = Join-Path $snapshotDir 'blobs'

if (-not (Test-Path $manifestPath)) { throw "Missing backup-manifest.json in $snapshotDir" }
if (-not (Test-Path $dumpPath)) { throw "Missing postgres/yesson.dump in $snapshotDir" }

$manifest = Get-Content -Path $manifestPath -Raw | ConvertFrom-Json
$containerName = "yesson-restore-drill-$PID"
$drillDb = 'yesson_drill'
$drillUser = 'yesson'
$drillPassword = 'yesson_drill_password'
$drillDatabaseUrl = "postgres://${drillUser}:${drillPassword}@127.0.0.1:${DrillPort}/${drillDb}"

$checks = [ordered]@{
  dumpChecksum = $false
  pgRestore = $false
  rowCountsMatch = $false
  blobIntegrity = $false
  yessonHealthCheck = $false
}
$errors = @()

Write-Host "=== Yesson Clean-Container Restore Drill ==="
Write-Host "Snapshot: $snapshotDir"

try {
  # [1/5] Verify dump SHA-256 against manifest
  Write-Host "[1/5] Verifying dump SHA-256 integrity..."
  $actualDumpSha = (Get-FileHash -Path $dumpPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $expectedDumpSha = [string]$manifest.postgres.dumpSha256
  if ($actualDumpSha -ne $expectedDumpSha.ToLowerInvariant()) {
    throw "Dump SHA-256 mismatch! expected=$expectedDumpSha actual=$actualDumpSha"
  }
  $checks.dumpChecksum = $true

  # [2/5] Start clean ephemeral Postgres 17 container
  Write-Host "[2/5] Starting clean ephemeral container $containerName ($PostgresImage on port $DrillPort)..."
  & docker run -d --name $containerName `
    -e "POSTGRES_USER=$drillUser" `
    -e "POSTGRES_PASSWORD=$drillPassword" `
    -e "POSTGRES_DB=$drillDb" `
    -p "127.0.0.1:${DrillPort}:5432" `
    $PostgresImage | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to start ephemeral Postgres container" }

  $ready = $false
  for ($attempt = 0; $attempt -lt 30; $attempt += 1) {
    & docker exec $containerName pg_isready -h 127.0.0.1 -U $drillUser -d $drillDb *> $null
    if ($LASTEXITCODE -eq 0) {
      $ready = $true
      break
    }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) {
    throw "Ephemeral Postgres container did not become ready within 30s"
  }

  # [3/5] Restore custom dump into clean Postgres
  Write-Host "[3/5] Restoring yesson.dump into clean Postgres container..."
  $procInfo = New-Object System.Diagnostics.ProcessStartInfo
  $procInfo.FileName = 'docker'
  $procInfo.Arguments = "exec -i $containerName pg_restore -U $drillUser -d $drillDb --no-owner --no-privileges --exit-on-error"
  $procInfo.RedirectStandardInput = $true
  $procInfo.RedirectStandardOutput = $true
  $procInfo.RedirectStandardError = $true
  $procInfo.UseShellExecute = $false
  $proc = [System.Diagnostics.Process]::Start($procInfo)
  $fileStream = [System.IO.File]::OpenRead($dumpPath)
  try {
    $fileStream.CopyTo($proc.StandardInput.BaseStream)
  } finally {
    $fileStream.Close()
    $proc.StandardInput.Close()
  }
  $stderr = $proc.StandardError.ReadToEnd()
  $proc.WaitForExit()
  if ($proc.ExitCode -ne 0) {
    throw "pg_restore failed (exit $($proc.ExitCode)): $stderr"
  }
  $checks.pgRestore = $true

  # [4/5] Verify table row counts + content-addressed blob SHA-256 hashes
  Write-Host "[4/5] Verifying restored table row counts and blob SHA-256 checksums..."
  $expectedCounts = $manifest.postgres.rowCounts
  $rowMismatches = @()
  foreach ($prop in $expectedCounts.PSObject.Properties) {
    $tbl = $prop.Name
    $expected = [int64]$prop.Value
    if ($expected -lt 0) { continue }
    $actualRaw = (& docker exec $containerName psql -U $drillUser -d $drillDb -t -A -c "SELECT COUNT(*) FROM `"$tbl`";") -join "`n"
    if ($LASTEXITCODE -ne 0) { throw "Failed counting restored table $tbl" }
    $actual = [int64]$actualRaw.Trim()
    if ($actual -ne $expected) {
      $rowMismatches += "$tbl (expected=$expected, actual=$actual)"
    }
  }
  if ($rowMismatches.Count -gt 0) {
    throw "Restored row count mismatches: $($rowMismatches -join '; ')"
  }
  $checks.rowCountsMatch = $true

  $verifiedBlobs = 0
  if (Test-Path $blobsDir) {
    $blobFiles = Get-ChildItem -Path $blobsDir -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { -not $_.Name.EndsWith('.meta.json') }
    foreach ($bf in $blobFiles) {
      if ($bf.Name -match '^[0-9a-fA-F]{64}$') {
        $actualBlobSha = (Get-FileHash -Path $bf.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualBlobSha -ne $bf.Name.ToLowerInvariant()) {
          throw "Corrupted blob in backup: $($bf.FullName) (expected=$($bf.Name), actual=$actualBlobSha)"
        }
      }
      $verifiedBlobs += 1
    }
  }
  $checks.blobIntegrity = $true

  # [5/5] Boot clean Yesson server check against restored DB & BlobStore
  Write-Host "[5/5] Verifying Yesson server /health against restored Postgres + BlobStore..."
  Push-Location $repoRoot
  try {
    $prevDb = $env:DATABASE_URL
    $prevDriver = $env:BLOB_STORE_DRIVER
    $prevBlobDir = $env:BLOB_STORE_LOCAL_DIR
    $env:DATABASE_URL = $drillDatabaseUrl
    $env:BLOB_STORE_DRIVER = 'local-fs'
    $env:BLOB_STORE_LOCAL_DIR = $blobsDir
    try {
      $healthOut = & pnpm yesson health
      if ($LASTEXITCODE -ne 0) {
        throw "Clean Yesson server health verification failed: $($healthOut -join "`n")"
      }
    } finally {
      $env:DATABASE_URL = $prevDb
      $env:BLOB_STORE_DRIVER = $prevDriver
      $env:BLOB_STORE_LOCAL_DIR = $prevBlobDir
    }
  } finally {
    Pop-Location
  }
  $checks.yessonHealthCheck = $true

  $report = [ordered]@{
    status = 'PASS'
    snapshot = $snapshotDir
    verifiedBlobs = $verifiedBlobs
    checks = $checks
  }
  Write-Host "RESTORE DRILL PASS: all 5 integrity checks succeeded (verifiedBlobs=$verifiedBlobs)."
  Write-Output ($report | ConvertTo-Json -Depth 5 -Compress)
} catch {
  $errors += $_.Exception.Message
  $report = [ordered]@{
    status = 'FAIL'
    snapshot = $snapshotDir
    checks = $checks
    errors = $errors
  }
  Write-Error "RESTORE DRILL FAIL: $($_.Exception.Message)"
  Write-Output ($report | ConvertTo-Json -Depth 5 -Compress)
  exit 1
} finally {
  if (-not $KeepContainer) {
    & docker rm -f $containerName *> $null
  }
}
