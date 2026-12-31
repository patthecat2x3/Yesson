<#
.SYNOPSIS
    Yesson Automated Trunk-Based Git Gate (Code `main` + Obsidian Vault orphan branch `vault`).
.DESCRIPTION
    Eliminates unmerged branches, dirty working trees, and forgotten pushes when jumping between
    prompts and Brand-New Chats.

    Phases:
      Start     - Pre-flight check: asserts `main`, 0 unmerged branches, clean tree, pulls --ff-only,
                  syncs vault if behind, and saves rollback ref `refs/checkpoints/pre-<PromptId>`.
      Check     - Read-only health summary of BOTH D:\DEV\yesson (main) and D:\DEV\yesson-vault (vault).
      Finish    - Closeout gate: asserts `main` + 0 unmerged branches, scans for secrets, runs
                  `pnpm typecheck`, `pnpm lint`, `pnpm test`, commits & pushes `main` (+ optional
                  milestone tag), then commits & pushes `D:\DEV\yesson-vault` to orphan branch `vault`.
      Rollback  - Restores D:\DEV\yesson cleanly to `refs/checkpoints/pre-<PromptId>`.
      SyncVault - Standalone commit & push of D:\DEV\yesson-vault onto orphan branch `vault`.
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File infra/scripts/git-run.ps1 -Phase Start -PromptId P-M00-03
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File infra/scripts/git-run.ps1 -Phase Finish -PromptId P-M00-03 -Message "feat(ms-00): editor 5k & postgres 100k spikes" -MilestoneTag ms-00
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File infra/scripts/git-run.ps1 -Phase Check
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("Start", "Check", "Finish", "Rollback", "SyncVault")]
    [string]$Phase,

    [string]$PromptId = "",
    [string]$Message = "",
    [string]$MilestoneTag = "",
    [switch]$SkipVerify,
    [switch]$DryRun,
    [string]$RepoPath = "D:\DEV\yesson",
    [string]$VaultPath = "D:\DEV\yesson-vault",
    [string]$RemoteUrl = "https://github.com/patthecat2x3/Yesson.git",
    [string]$VaultRemoteUrl = "https://github.com/patthecat2x3/yesson-vault.git",
    [string]$VaultBranch = "vault",
    [switch]$SkipVaultSync
)

$ErrorActionPreference = "Stop"

function Invoke-GitStrict {
    param([string]$Dir, [string[]]$ArgsList)
    Push-Location $Dir
    try {
        & git @ArgsList
        if ($LASTEXITCODE -ne 0) {
            throw "git $($ArgsList -join ' ') failed in $Dir (exit $LASTEXITCODE)"
        }
    }
    finally {
        Pop-Location
    }
}

function Get-GitOutput {
    param([string]$Dir, [string[]]$ArgsList)
    Push-Location $Dir
    try {
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        $out = (& git @ArgsList 2>$null)
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prev
        return @{ Code = $code; Text = (($out | Out-String).Trim()) }
    }
    finally {
        Pop-Location
    }
}

function Assert-GitIdentityAndRemote {
    param(
        [string]$Dir,
        [string]$ExpectedRemotePattern = '(?i)^(?:https://github\.com/|git@github\.com:)patthecat2x3/Yesson(?:\.git)?$',
        [string]$ExpectedRemoteLabel = 'patthecat2x3/Yesson',
        [switch]$SkipRemoteCheck
    )

    if (-not $SkipRemoteCheck) {
        $originUrl = (Get-GitOutput $Dir @("remote", "get-url", "origin")).Text
        if ($originUrl -notmatch $ExpectedRemotePattern) {
            throw "[$Dir] Remote 'origin' must point to '$ExpectedRemoteLabel' (found: '$originUrl'). Run: git remote set-url origin $RemoteUrl"
        }
    }

    $userName = (Get-GitOutput $Dir @("config", "user.name")).Text
    if ($userName -ne "patthecat2x3") {
        throw "[$Dir] git user.name must be 'patthecat2x3' (found: '$userName'). Run: git config user.name `"patthecat2x3`""
    }

    $userEmail = (Get-GitOutput $Dir @("config", "user.email")).Text
    if ($userEmail -notmatch '^[^@\s]+@users\.noreply\.github\.com$') {
        throw "[$Dir] git user.email must use '@users.noreply.github.com' (found: '$userEmail'). Run: git config user.email `"119509750+patthecat2x3@users.noreply.github.com`""
    }
}

function Assert-TrunkCleanAndNoUnmerged {
    param([string]$Dir, [string]$ExpectedBranch, [switch]$RequireCleanTree)

    $branchRes = Get-GitOutput $Dir @("branch", "--show-current")
    if ($branchRes.Text -ne $ExpectedBranch) {
        throw "[$Dir] Expected branch '$ExpectedBranch', but currently on '$($branchRes.Text)'. Merge/delete stray branch or run P-OPS-04 recovery before continuing."
    }

    $unmergedRes = Get-GitOutput $Dir @("branch", "--no-merged", $ExpectedBranch)
    if (-not [string]::IsNullOrWhiteSpace($unmergedRes.Text)) {
        throw "[$Dir] UNMERGED LOCAL BRANCHES DETECTED:`n$($unmergedRes.Text)`nMerge them into '$ExpectedBranch' and delete them (`git branch -d <branch>`) before switching prompts/chats."
    }

    $allBranches = (Get-GitOutput $Dir @("for-each-ref", "--format=%(refname:short)", "refs/heads/")).Text -split "`r?`n" | Where-Object { $_ -and $_ -ne $ExpectedBranch }
    if ($allBranches.Count -gt 0) {
        Write-Host "[$Dir] Cleaning already-merged leftover local branches: $($allBranches -join ', ')" -ForegroundColor Yellow
        if (-not $DryRun) {
            foreach ($b in $allBranches) {
                Invoke-GitStrict $Dir @("branch", "-d", $b)
            }
        }
    }

    if ($RequireCleanTree) {
        $statusRes = Get-GitOutput $Dir @("status", "--porcelain")
        if (-not [string]::IsNullOrWhiteSpace($statusRes.Text)) {
            throw "[$Dir] WORKING TREE IS DIRTY:`n$($statusRes.Text)`nFinish/commit previous work or run P-OPS-04 recovery before starting a new prompt."
        }
    }
}

function Test-NoStagedSecrets {
    param([string]$Dir)
    $stagedFiles = (Get-GitOutput $Dir @("diff", "--cached", "--name-only")).Text -split "`r?`n" | Where-Object { $_ }
    $badFiles = $stagedFiles | Where-Object {
        $_ -match '(^|/)\.env($|\.(?!example$))' -or $_ -match '\.(pem|key|p12|pfx|keystore|jks)$'
    }
    if ($badFiles.Count -gt 0) {
        throw "[$Dir] SECRET FILE BLOCKED FROM COMMIT: $($badFiles -join ', ')"
    }

    $stagedDiff = (Get-GitOutput $Dir @("diff", "--cached", "-U0", "--", ":!.githooks/*", ":!infra/scripts/git-run.ps1")).Text
    if ($stagedDiff -match '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----' -or $stagedDiff -match '(?m)^\+.*(ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,})') {
        throw "[$Dir] POTENTIAL SECRET TOKEN OR PRIVATE KEY DETECTED IN STAGED DIFF. Remove before committing."
    }
}

function Sync-VaultBranch {
    param([string]$CommitMsg)

    if ($SkipVaultSync) {
        Write-Host "[Vault] Vault remote sync disabled (-SkipVaultSync)." -ForegroundColor Yellow
        return
    }

    if (-not (Test-Path (Join-Path $VaultPath ".git"))) {
        Write-Host "[Vault] Not a Git repository at $VaultPath — skipping vault sync." -ForegroundColor Yellow
        return
    }

    Write-Host "=== Syncing Obsidian Vault ($VaultPath -> $VaultRemoteUrl [$VaultBranch]) ===" -ForegroundColor Cyan
    $vaultOrigin = (Get-GitOutput $VaultPath @("remote", "get-url", "origin")).Text
    if ($vaultOrigin -match '(?i)^(?:https://github\.com/|git@github\.com:)patthecat2x3/Yesson(?:\.git)?$') {
        throw "[$VaultPath] BLOCKED: Docs Vault 'origin' still points to public code repo '$vaultOrigin'. Move it to your private vault repo: git -C $VaultPath remote set-url origin $VaultRemoteUrl"
    }
    if (-not [string]::IsNullOrWhiteSpace($VaultRemoteUrl)) {
        Assert-GitIdentityAndRemote -Dir $VaultPath -ExpectedRemotePattern ("(?i)^" + [regex]::Escape($VaultRemoteUrl) + "$") -ExpectedRemoteLabel $VaultRemoteUrl
    }
    else {
        Assert-GitIdentityAndRemote -Dir $VaultPath -SkipRemoteCheck
    }
    Assert-TrunkCleanAndNoUnmerged -Dir $VaultPath -ExpectedBranch $VaultBranch

    # Check if the separate private vault remote exists & is reachable
    $prevPrompt = $env:GIT_TERMINAL_PROMPT
    $env:GIT_TERMINAL_PROMPT = "0"
    try {
        $remotePing = Get-GitOutput $VaultPath @("ls-remote", "--heads", "origin", $VaultBranch)
    }
    finally {
        $env:GIT_TERMINAL_PROMPT = $prevPrompt
    }

    $remoteReachable = ($remotePing.Code -eq 0)
    if ($remoteReachable -and -not [string]::IsNullOrWhiteSpace($remotePing.Text)) {
        Invoke-GitStrict $VaultPath @("fetch", "origin", $VaultBranch)
        $statusNow = Get-GitOutput $VaultPath @("status", "--porcelain")
        $behindCount = (Get-GitOutput $VaultPath @("rev-list", "--count", "HEAD..origin/$VaultBranch")).Text
        if ($behindCount -and [int]$behindCount -gt 0) {
            if ([string]::IsNullOrWhiteSpace($statusNow.Text)) {
                Invoke-GitStrict $VaultPath @("pull", "--ff-only", "origin", $VaultBranch)
            }
            else {
                throw "[Vault] origin/$VaultBranch is ahead by $behindCount commit(s) while local vault has uncommitted edits. Reconcile manually before pushing."
            }
        }
    }

    $vaultDirty = (Get-GitOutput $VaultPath @("status", "--porcelain")).Text
    if (-not [string]::IsNullOrWhiteSpace($vaultDirty)) {
        if ($DryRun) {
            Write-Host "[Vault] (DryRun) Would stage, commit ('$CommitMsg'), and push to origin/$VaultBranch"
        }
        else {
            Invoke-GitStrict $VaultPath @("add", "-A")
            Test-NoStagedSecrets -Dir $VaultPath
            Invoke-GitStrict $VaultPath @("commit", "-m", $CommitMsg)
        }
    }
    else {
        Write-Host "[Vault] Working tree already clean." -ForegroundColor Green
    }

    if (-not $DryRun) {
        if ($remoteReachable) {
            Invoke-GitStrict $VaultPath @("push", "-u", "origin", $VaultBranch)
            Write-Host "[Vault] Synced cleanly to $VaultRemoteUrl ($VaultBranch)." -ForegroundColor Green
        }
        else {
            Write-Host "[Vault] Committed locally on '$VaultBranch'. Separate private remote '$VaultRemoteUrl' is not created/reachable yet — create it as a Private repo on GitHub and run 'pnpm git:sync-vault' to push." -ForegroundColor Yellow
        }
    }
}

switch ($Phase) {
    "Check" {
        Write-Host "=== Yesson Git Health Check ===" -ForegroundColor Cyan
        foreach ($item in @(
            @{ Name = "Code Repo"; Dir = $RepoPath; Branch = "main" },
            @{ Name = "Docs Vault"; Dir = $VaultPath; Branch = $VaultBranch }
        )) {
            Write-Host "`n[$($item.Name)] $($item.Dir)" -ForegroundColor White
            if (-not (Test-Path (Join-Path $item.Dir ".git"))) {
                Write-Host "  NOT INITIALIZED (.git missing)" -ForegroundColor Red
                continue
            }
            $cur = (Get-GitOutput $item.Dir @("branch", "--show-current")).Text
            $unmerged = (Get-GitOutput $item.Dir @("branch", "--no-merged", $item.Branch)).Text
            $dirty = (Get-GitOutput $item.Dir @("status", "--porcelain")).Text
            $head = (Get-GitOutput $item.Dir @("log", "-1", "--oneline")).Text
            $hooks = (Get-GitOutput $item.Dir @("config", "core.hooksPath")).Text
            $origin = (Get-GitOutput $item.Dir @("remote", "get-url", "origin")).Text
            $uName = (Get-GitOutput $item.Dir @("config", "user.name")).Text
            $uEmail = (Get-GitOutput $item.Dir @("config", "user.email")).Text
            $sb = (Get-GitOutput $item.Dir @("status", "-sb")).Text -split "`r?`n" | Select-Object -First 1

            Write-Host "  Origin:   $origin"
            Write-Host "  Identity: $uName <$uEmail>"
            Write-Host "  Status:   $sb (current: $cur, expected: $($item.Branch))"
            Write-Host "  HEAD:     $head"
            Write-Host "  Hooks:    $(if ($hooks) { $hooks } else { '(default)' })"
            Write-Host "  Unmerged: $(if ($unmerged) { $unmerged } else { '0 (CLEAN)' })" -ForegroundColor $(if ($unmerged) { "Red" } else { "Green" })
            Write-Host "  Dirty:    $(if ($dirty) { ($dirty -split "`r?`n").Count.ToString() + ' file(s)' } else { '0 (CLEAN)' })" -ForegroundColor $(if ($dirty) { "Yellow" } else { "Green" })
        }

        $cps = (Get-GitOutput $RepoPath @("for-each-ref", "--format=%(refname:short) -> %(objectname:short)", "refs/checkpoints/")).Text
        Write-Host "`n[Checkpoints] $(if ($cps) { "`n$cps" } else { 'None active' })" -ForegroundColor Cyan
    }

    "Start" {
        if ([string]::IsNullOrWhiteSpace($PromptId)) {
            throw "-PromptId is required for -Phase Start (e.g., -PromptId P-M00-03)."
        }

        Write-Host "=== Pre-Flight Start Gate for $PromptId ===" -ForegroundColor Cyan
        Assert-GitIdentityAndRemote -Dir $RepoPath
        Assert-TrunkCleanAndNoUnmerged -Dir $RepoPath -ExpectedBranch "main" -RequireCleanTree

        # Ensure hooks are active
        $hooks = (Get-GitOutput $RepoPath @("config", "core.hooksPath")).Text
        if ($hooks -ne ".githooks" -and -not $DryRun) {
            Invoke-GitStrict $RepoPath @("config", "core.hooksPath", ".githooks")
        }

        Write-Host "[1/3] Pulling latest origin/main (--ff-only)..."
        if (-not $DryRun) {
            Invoke-GitStrict $RepoPath @("fetch", "origin", "main")
            Invoke-GitStrict $RepoPath @("pull", "--ff-only", "origin", "main")
        }

        Write-Host "[2/3] Checking Obsidian Vault ($VaultPath)..."
        if (-not $SkipVaultSync -and (Test-Path (Join-Path $VaultPath ".git"))) {
            Assert-TrunkCleanAndNoUnmerged -Dir $VaultPath -ExpectedBranch $VaultBranch
            $prevPrompt = $env:GIT_TERMINAL_PROMPT
            $env:GIT_TERMINAL_PROMPT = "0"
            try {
                $remoteVault = Get-GitOutput $VaultPath @("ls-remote", "--heads", "origin", $VaultBranch)
            }
            finally {
                $env:GIT_TERMINAL_PROMPT = $prevPrompt
            }
            if ($remoteVault.Code -eq 0 -and -not [string]::IsNullOrWhiteSpace($remoteVault.Text) -and -not $DryRun) {
                Invoke-GitStrict $VaultPath @("fetch", "origin", $VaultBranch)
                $vDirty = (Get-GitOutput $VaultPath @("status", "--porcelain")).Text
                if ([string]::IsNullOrWhiteSpace($vDirty)) {
                    Invoke-GitStrict $VaultPath @("pull", "--ff-only", "origin", $VaultBranch)
                }
            }
        }

        $headSha = (Get-GitOutput $RepoPath @("rev-parse", "--short", "HEAD")).Text
        Write-Host "[3/3] Recording rollback checkpoint refs/checkpoints/pre-$PromptId @ $headSha..."
        if (-not $DryRun) {
            Invoke-GitStrict $RepoPath @("update-ref", "refs/checkpoints/pre-$PromptId", "HEAD")
        }

        Write-Host "PRE-FLIGHT PASS: Ready to execute $PromptId on clean main @ $headSha." -ForegroundColor Green
    }

    "Finish" {
        if ([string]::IsNullOrWhiteSpace($PromptId)) {
            throw "-PromptId is required for -Phase Finish (e.g., -PromptId P-M00-03)."
        }
        if ([string]::IsNullOrWhiteSpace($Message)) {
            throw "-Message is required for -Phase Finish (Conventional Commit summary)."
        }

        Write-Host "=== Closeout Finish Gate for $PromptId ===" -ForegroundColor Cyan
        Assert-GitIdentityAndRemote -Dir $RepoPath
        Assert-TrunkCleanAndNoUnmerged -Dir $RepoPath -ExpectedBranch "main"

        if (-not $SkipVerify) {
            Write-Host "[1/4] Running verification gate (pnpm typecheck, lint, test)..."
            Push-Location $RepoPath
            try {
                & pnpm typecheck
                if ($LASTEXITCODE -ne 0) { throw "pnpm typecheck failed" }
                & pnpm lint
                if ($LASTEXITCODE -ne 0) { throw "pnpm lint failed" }
                & pnpm test
                if ($LASTEXITCODE -ne 0) { throw "pnpm test failed" }
            }
            finally {
                Pop-Location
            }
        }
        else {
            Write-Host "[1/4] Verification skipped (-SkipVerify)." -ForegroundColor Yellow
        }

        $commitTitle = if ($Message -match [regex]::Escape($PromptId)) { $Message } else { "$Message ($PromptId)" }
        $repoDirty = (Get-GitOutput $RepoPath @("status", "--porcelain")).Text

        Write-Host "[2/4] Committing & pushing main..."
        if (-not [string]::IsNullOrWhiteSpace($repoDirty)) {
            if ($DryRun) {
                Write-Host "  (DryRun) Would stage, scan secrets, commit '$commitTitle', and push origin main"
            }
            else {
                Invoke-GitStrict $RepoPath @("add", "-A")
                Test-NoStagedSecrets -Dir $RepoPath
                Invoke-GitStrict $RepoPath @("commit", "-m", $commitTitle)
            }
        }
        else {
            Write-Host "  Code repo already clean; ensuring origin/main is up to date." -ForegroundColor Green
        }

        if (-not $DryRun) {
            Invoke-GitStrict $RepoPath @("push", "origin", "main")
            if (-not [string]::IsNullOrWhiteSpace($MilestoneTag)) {
                Invoke-GitStrict $RepoPath @("tag", "-f", $MilestoneTag)
                Invoke-GitStrict $RepoPath @("push", "origin", "refs/tags/$MilestoneTag")
                Write-Host "  Tagged & pushed milestone tag: $MilestoneTag" -ForegroundColor Cyan
            }
        }

        Write-Host "[3/4] Syncing Obsidian Vault..."
        Sync-VaultBranch -CommitMsg "docs(vault): sync after $PromptId"

        Write-Host "[4/4] Removing temporary checkpoint ref..."
        $cpRef = "refs/checkpoints/pre-$PromptId"
        $cpExists = (Get-GitOutput $RepoPath @("show-ref", "--verify", "--quiet", $cpRef)).Code -eq 0
        if ($cpExists -and -not $DryRun) {
            Invoke-GitStrict $RepoPath @("update-ref", "-d", $cpRef)
        }

        $finalSha = (Get-GitOutput $RepoPath @("rev-parse", "--short", "HEAD")).Text
        Write-Host "CLOSEOUT PASS: $PromptId committed & pushed on main @ $finalSha + vault synced." -ForegroundColor Green
    }

    "Rollback" {
        if ([string]::IsNullOrWhiteSpace($PromptId)) {
            throw "-PromptId is required for -Phase Rollback."
        }
        $cpRef = "refs/checkpoints/pre-$PromptId"
        $cpCheck = Get-GitOutput $RepoPath @("rev-parse", "--short", $cpRef)
        if ($cpCheck.Code -ne 0) {
            throw "No checkpoint found at $cpRef."
        }
        Write-Host "Rolling back $RepoPath to $cpRef ($($cpCheck.Text))..." -ForegroundColor Yellow
        if (-not $DryRun) {
            Invoke-GitStrict $RepoPath @("reset", "--hard", $cpRef)
            Invoke-GitStrict $RepoPath @("clean", "-fd")
            Invoke-GitStrict $RepoPath @("update-ref", "-d", $cpRef)
        }
        Write-Host "ROLLBACK COMPLETE: Restored clean main @ $($cpCheck.Text)." -ForegroundColor Green
    }

    "SyncVault" {
        $msg = if ([string]::IsNullOrWhiteSpace($Message)) { "docs(vault): manual sync" } else { $Message }
        Sync-VaultBranch -CommitMsg $msg
    }
}
