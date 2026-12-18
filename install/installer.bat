@echo off
REM @version 2.5
REM Requests Administrator elevation, then creates and runs setup-signer.ps1 to:
REM   1. Install Node.js LTS (winget, verified nodejs.org MSI, or verified ZIP fallback on 1603)
REM   2. Download https://github.com/HerobrinePE/ticket-tool-/tree/main/src into INSTALL_DIR
REM   3. Install dependencies and devDependencies for package.json (npm install --include=dev)
REM   4. Allow TCP port 8787 in Windows Firewall and optionally auto-forward it via router UPnP
REM   5. Write run-dev.bat (npm run dev) and create a linked Desktop shortcut
REM Double-click this file from anywhere (even Downloads).

setlocal DisableDelayedExpansion
chcp 65001 >nul 2>&1
title Wizz Signer Setup (Node.js + GitHub + Port 8787 + Runner)

REM --- Optional customization ---
set "REPO_OWNER=HerobrinePE"
set "REPO_NAME=ticket-tool-"
set "REPO_BRANCH=main"
set "REPO_SUBDIR=src"
set "INSTALL_DIR=%USERPROFILE%\WizzSigner"
set "PS_SCRIPT_FILE=setup-signer.ps1"
set "RUNNER_FILE=run-dev.bat"
set "SHORTCUT_NAME=Wizz Signer"
set "BRIDGE_PORT=8787"
set "FIREWALL_PROFILE=Private,Domain"
REM ENABLE_UPNP_FORWARD: ask = show popup prompt with security note, 1 = auto-forward, 0 = firewall only
set "ENABLE_UPNP_FORWARD=ask"
REM DELETE_INSTALLER_ON_SUCCESS: 1 = remove setup-signer.ps1 and this .bat after closing the completion popup, 0 = keep them
set "DELETE_INSTALLER_ON_SUCCESS=1"
REM ------------------------------

echo ============================================================
echo   Wizz Signer Setup (Administrator)
echo   1. Install Node.js LTS
echo   2. Download GitHub src folder
echo   3. Install dependencies + devDependencies
echo   4. Open port 8787 (Firewall + router UPnP)
echo   5. Create runner + Desktop shortcut (npm run dev)
echo ============================================================
echo.

set "PS_EXE="
where powershell.exe >nul 2>&1
if not errorlevel 1 set "PS_EXE=powershell.exe"
if not defined PS_EXE if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not defined PS_EXE goto :no_powershell

set "WIZZ_SELF=%~f0"
set "IS_ADMIN=0"
fltmc >nul 2>&1 && set "IS_ADMIN=1"
if "%IS_ADMIN%"=="0" net session >nul 2>&1 && set "IS_ADMIN=1"
if "%IS_ADMIN%"=="1" goto :is_elevated
if /i "%~1"=="--elevated" goto :elevate_failed

echo Requesting Administrator permission (click Yes on the Windows prompt)...
"%PS_EXE%" -NoProfile -Command "$q=[char]34; $s=$env:WIZZ_SELF; if($s.Contains($q)){throw 'Invalid script path.'}; $a='/d /c '+$q+$q+$s+$q+' --elevated'+$q; try{[void](Start-Process -FilePath $env:ComSpec -ArgumentList $a -Verb RunAs -PassThru)}catch [System.ComponentModel.Win32Exception]{if($_.Exception.NativeErrorCode -eq 1223){exit 1223}; throw}"
set "ELEV_EXIT=%ERRORLEVEL%"
if "%ELEV_EXIT%"=="0" exit /b 0
if "%ELEV_EXIT%"=="1223" goto :elevate_cancelled
goto :elevate_failed

:is_elevated
if not defined TEMP set "TEMP=%SystemRoot%\Temp"
if not defined INSTALL_DIR set "INSTALL_DIR=%~dp0WizzSigner"
if "%INSTALL_DIR:~-1%"=="\" set "INSTALL_DIR=%INSTALL_DIR:~0,-1%"

if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"
if not exist "%INSTALL_DIR%" goto :mkdir_failed

set "WIZZ_INSTALL_DIR=%INSTALL_DIR%"
set "WIZZ_PS=%INSTALL_DIR%\%PS_SCRIPT_FILE%"
set "WIZZ_REPO_OWNER=%REPO_OWNER%"
set "WIZZ_REPO_NAME=%REPO_NAME%"
set "WIZZ_REPO_BRANCH=%REPO_BRANCH%"
set "WIZZ_REPO_SUBDIR=%REPO_SUBDIR%"
set "WIZZ_REPO_SUBDIR_SET=1"
set "WIZZ_RUNNER_FILE=%RUNNER_FILE%"
set "WIZZ_SHORTCUT_NAME=%SHORTCUT_NAME%"
set "WIZZ_BRIDGE_PORT=%BRIDGE_PORT%"
set "WIZZ_FIREWALL_PROFILE=%FIREWALL_PROFILE%"
set "WIZZ_ENABLE_UPNP=%ENABLE_UPNP_FORWARD%"
set "WIZZ_DELETE_INSTALLER=%DELETE_INSTALLER_ON_SUCCESS%"
set "WIZZ_AUTO_RERAN=0"

echo Writing PowerShell setup script...
"%PS_EXE%" -NoProfile -Command "$ErrorActionPreference='Stop'; $t=[IO.File]::ReadAllText($env:WIZZ_SELF,[Text.Encoding]::UTF8); $p='(?ms)^#===WIZZ_'+'PS_START===\r?\n(.*?)\r?\n#===WIZZ_'+'PS_END===\r?$'; $m=[regex]::Match($t,$p); if(-not $m.Success){throw 'Embedded PowerShell section not found.'}; $d=[IO.Path]::GetDirectoryName($env:WIZZ_PS); if($d -and -not (Test-Path -LiteralPath $d -PathType Container)){[void][IO.Directory]::CreateDirectory($d)}; $ex=Get-Item -LiteralPath $env:WIZZ_PS -Force -ErrorAction SilentlyContinue; if($ex -and ($ex.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Refusing to overwrite symbolic link.'}; $nl=[Environment]::NewLine; $body=($m.Groups[1].Value -replace '\r?\n',$nl)+$nl; [IO.File]::WriteAllBytes($env:WIZZ_PS,[Text.Encoding]::ASCII.GetBytes($body))"
if errorlevel 1 goto :write_failed

:run_ps
echo Running PowerShell setup script...
echo.
"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%WIZZ_PS%"
set "RUN_EXIT=%ERRORLEVEL%"

echo.
if "%RUN_EXIT%"=="0" goto :setup_success
if "%RUN_EXIT%"=="43" goto :setup_success_no_popup
if "%RUN_EXIT%"=="42" if not "%WIZZ_AUTO_RERAN%"=="1" goto :auto_rerun
goto :setup_failed

:auto_rerun
set "WIZZ_AUTO_RERAN=1"
echo [INFO] Node.js was just installed. Waiting 2 seconds and rerunning setup automatically...
echo.
timeout /t 2 /nobreak >nul 2>&1
goto :run_ps

:no_powershell
echo [ERROR] Windows PowerShell was not found on this machine.
set "RUN_EXIT=1"
goto :finish

:elevate_cancelled
echo [ERROR] Administrator permission was declined. Please re-run and click Yes.
set "RUN_EXIT=1"
goto :finish

:elevate_failed
echo [ERROR] Could not elevate to Administrator. Right-click this file and choose "Run as administrator".
set "RUN_EXIT=1"
goto :finish

:mkdir_failed
echo [ERROR] Could not create the install folder: "%INSTALL_DIR%"
set "RUN_EXIT=1"
goto :finish

:write_failed
echo [ERROR] Could not write the PowerShell script to: "%WIZZ_PS%"
set "RUN_EXIT=1"
goto :finish

:setup_failed
echo [ERROR] Setup did not finish cleanly (exit code %RUN_EXIT%).
if "%WIZZ_NO_PAUSE%"=="1" goto :finish
echo If Node.js was just installed, rerunning setup usually resolves it.
where choice.exe >nul 2>&1
if errorlevel 1 goto :setup_failed_fallback
choice /c YN /n /m "Rerun setup now? [Y/N]: "
if errorlevel 2 goto :finish_no_pause
if errorlevel 1 goto :manual_rerun
goto :finish_no_pause

:manual_rerun
set "WIZZ_AUTO_RERAN=1"
echo.
echo Rerunning setup...
echo.
goto :run_ps

:setup_failed_fallback
echo Close this window and double-click setup-and-run.bat to rerun it.
goto :finish

:setup_success_no_popup
if not "%WIZZ_NO_PAUSE%"=="1" pause
:setup_success
set "RUN_EXIT=0"
if not "%DELETE_INSTALLER_ON_SUCCESS%"=="1" goto :finish_no_pause
if "%WIZZ_NO_PAUSE%"=="1" goto :finish_no_pause
echo Deleting installer files...
if /i not "%WIZZ_PS%"=="%~f0" if exist "%WIZZ_PS%" del /f /q "%WIZZ_PS%" >nul 2>&1
(goto) 2>nul & del /f /q "%~f0" >nul 2>&1 & cmd /c exit /b 0

:finish
if not "%WIZZ_NO_PAUSE%"=="1" pause
:finish_no_pause
exit /b %RUN_EXIT%

#===WIZZ_PS_START===
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$script:NodeInstallAttempted = $false
$script:UserCancelled = $false

function Enable-Tls12 {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
}

function Test-IsAdministrator {
    try {
        $id = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal ($id)
        return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Add-PersistentUserPath {
    param([string]$DirToAdd)
    if ([string]::IsNullOrWhiteSpace($DirToAdd)) { return }
    $norm = $DirToAdd.Trim().TrimEnd('\')
    if (-not $norm -or -not (Test-Path -LiteralPath $norm -PathType Container)) { return }
    try {
        $current = [Environment]::GetEnvironmentVariable('Path', 'User')
        $parts = New-Object System.Collections.Generic.List[string]
        $exists = $false
        if (-not [string]::IsNullOrWhiteSpace($current)) {
            foreach ($entry in ($current -split ';')) {
                $t = $entry.Trim()
                if ($t.Length -eq 0) { continue }
                if ($t.TrimEnd('\').Equals($norm, [System.StringComparison]::OrdinalIgnoreCase)) {
                    $exists = $true
                }
                [void]$parts.Add($t)
            }
        }
        if (-not $exists) {
            [void]$parts.Add($norm)
            [Environment]::SetEnvironmentVariable('Path', ($parts.ToArray() -join ';'), 'User')
        }
    } catch {
        Write-Host "  [NOTE] Could not persist $norm to User PATH ($($_.Exception.Message))." -ForegroundColor Yellow
    }
}

function Refresh-SessionEnvironment {
    $skip = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($k in @('PATH', 'TEMP', 'TMP', 'USERNAME', 'USERDOMAIN', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'COMSPEC', 'PATHEXT', 'PSMODULEPATH', 'NODE_ENV', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_ARCHITEW6432')) {
        [void]$skip.Add($k)
    }
    foreach ($scope in @('Machine', 'User')) {
        try {
            $vars = [Environment]::GetEnvironmentVariables($scope)
            foreach ($entry in $vars.GetEnumerator()) {
                $name = [string]$entry.Key
                if ([string]::IsNullOrWhiteSpace($name)) { continue }
                if ($name.StartsWith('WIZZ_', [System.StringComparison]::OrdinalIgnoreCase)) { continue }
                if ($skip.Contains($name)) { continue }
                [Environment]::SetEnvironmentVariable($name, [string]$entry.Value, 'Process')
            }
        } catch {}
    }
    Refresh-SessionPath
}

function Refresh-SessionPath {
    param([string]$PreferredDir = '')
    $parts = New-Object System.Collections.Generic.List[string]
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

    if (-not [string]::IsNullOrWhiteSpace($PreferredDir)) {
        $pref = $PreferredDir.Trim().TrimEnd('\')
        if ($pref -and (Test-Path -LiteralPath $pref -PathType Container) -and $seen.Add($pref)) {
            [void]$parts.Add($pref)
        }
    }

    $rawSources = @(
        [Environment]::GetEnvironmentVariable('Path', 'Machine'),
        [Environment]::GetEnvironmentVariable('Path', 'User'),
        $env:Path
    )
    foreach ($src in $rawSources) {
        if ([string]::IsNullOrWhiteSpace($src)) { continue }
        foreach ($entry in ($src -split ';')) {
            $trimmed = $entry.Trim().TrimEnd('\')
            if ($trimmed.Length -gt 0 -and $seen.Add($trimmed)) {
                [void]$parts.Add($trimmed)
            }
        }
    }

    $candidates = @()
    if ($env:LOCALAPPDATA) { $candidates += (Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') 'nodejs') }
    if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles 'nodejs') }
    $pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    if ($pf86) { $candidates += (Join-Path $pf86 'nodejs') }
    if ($env:APPDATA) { $candidates += (Join-Path $env:APPDATA 'npm') }

    foreach ($dir in $candidates) {
        $cleanDir = $dir.TrimEnd('\')
        if ((Test-Path -LiteralPath $cleanDir -PathType Container) -and $seen.Add($cleanDir)) {
            [void]$parts.Add($cleanDir)
        }
    }

    $env:Path = ($parts.ToArray() -join ';')
}

function Invoke-ProcessCapture {
    param(
        [string]$FilePath,
        [string]$Arguments = '',
        [string]$PrependPath = '',
        [int]$TimeoutMs = 30000
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $FilePath
    $psi.Arguments = $Arguments
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    if (-not [string]::IsNullOrWhiteSpace($PrependPath)) {
        $curPath = $psi.EnvironmentVariables['PATH']
        if ([string]::IsNullOrWhiteSpace($curPath)) {
            $psi.EnvironmentVariables['PATH'] = $PrependPath
        } else {
            $psi.EnvironmentVariables['PATH'] = $PrependPath + ';' + $curPath
        }
    }

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    try {
        try {
            [void]$proc.Start()
        } catch [System.ComponentModel.Win32Exception] {
            return @{
                Ok         = $false
                StartError = $true
                TimedOut   = $false
                ExitCode   = [int]$_.Exception.NativeErrorCode
                StdOut     = ''
                StdErr     = [string]$_.Exception.Message
            }
        } catch {
            return @{
                Ok         = $false
                StartError = $true
                TimedOut   = $false
                ExitCode   = -1
                StdOut     = ''
                StdErr     = [string]$_.Exception.Message
            }
        }

        $outTask = $proc.StandardOutput.ReadToEndAsync()
        $errTask = $proc.StandardError.ReadToEndAsync()
        if (-not $proc.WaitForExit($TimeoutMs)) {
            try { $proc.Kill() } catch {}
            return @{
                Ok         = $false
                StartError = $false
                TimedOut   = $true
                ExitCode   = -1
                StdOut     = ''
                StdErr     = "Timed out after $([int]($TimeoutMs / 1000))s."
            }
        }

        $exitCode = [int]$proc.ExitCode
        $stdout = if ($outTask.Wait(3000)) { [string]$outTask.Result } else { '' }
        $stderr = if ($errTask.Wait(3000)) { [string]$errTask.Result } else { '' }
        return @{
            Ok         = ($exitCode -eq 0)
            StartError = $false
            TimedOut   = $false
            ExitCode   = $exitCode
            StdOut     = $stdout
            StdErr     = $stderr
        }
    } finally {
        $proc.Dispose()
    }
}

function Get-VersionFromOutput {
    param([string]$Text)
    if ([string]::IsNullOrWhiteSpace($Text)) { return '' }
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($raw in ($Text -split "\r?\n")) {
        $t = $raw.Trim()
        if ($t.Length -gt 0) { [void]$lines.Add($t) }
    }
    foreach ($ln in $lines) {
        if ($ln -match '^v?\d+\.\d+\.\d+') { return $ln }
    }
    if ($lines.Count -gt 0) { return $lines[0] }
    return ''
}

function Format-ProcessFailure {
    param([string]$Label, [hashtable]$Result)
    $code = [int]$Result.ExitCode
    $hex = $code.ToString('X8')
    $hint = switch ($hex) {
        'C0000135' { 'missing DLL (install Microsoft Visual C++ Redistributable x64)' }
        'C0000139' { 'missing Windows API entry point (Windows version may be too old)' }
        'C000007B' { '32/64-bit binary mismatch' }
        'C000001D' { 'unsupported CPU instruction' }
        'C0000005' { 'access violation (check antivirus or blocked execution)' }
        'C0000022' { 'access denied (check antivirus or App Control)' }
        '00000005' { 'access denied' }
        '00000009' { 'unsupported Windows version' }
        '000000C1' { 'not a valid Win32 application (wrong CPU architecture)' }
        '000000D8' { 'incompatible Windows version or CPU architecture' }
        '000000E1' { 'blocked by Windows Defender / antivirus' }
        '000011C7' { 'blocked by Windows Application Control policy' }
        default    { '' }
    }
    $msg = if ($Result.TimedOut) {
        "$Label timed out"
    } elseif ($Result.StartError) {
        "$Label failed to start (code $code / 0x$hex)"
    } else {
        "$Label exited with code $code (0x$hex)"
    }
    if ($hint) { $msg = "$msg - $hint" }

    $detail = ''
    foreach ($raw in @([string]$Result.StdErr, [string]$Result.StdOut)) {
        if ([string]::IsNullOrWhiteSpace($raw)) { continue }
        $picked = New-Object System.Collections.Generic.List[string]
        foreach ($ln in ($raw -split "\r?\n")) {
            $t = $ln.Trim()
            if ($t.Length -gt 0) {
                [void]$picked.Add($t)
                if ($picked.Count -ge 2) { break }
            }
        }
        if ($picked.Count -gt 0) {
            $detail = ($picked.ToArray() -join ' | ')
            break
        }
    }
    if ($detail.Length -gt 240) { $detail = $detail.Substring(0, 240) + '...' }
    if ($detail) { $msg = "$msg [$detail]" }
    return $msg
}

function Find-NodeToolchain {
    param(
        [string]$PreferredDir = '',
        [System.Collections.IList]$Diagnostics = $null
    )
    Refresh-SessionPath -PreferredDir $PreferredDir

    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    $candidates = New-Object System.Collections.Generic.List[string]
    $addCandidate = {
        param([string]$PathToNode)
        if ([string]::IsNullOrWhiteSpace($PathToNode)) { return }
        $trimmed = $PathToNode.Trim()
        if ((Test-Path -LiteralPath $trimmed -PathType Leaf) -and $seen.Add($trimmed)) {
            [void]$candidates.Add($trimmed)
        }
    }

    if (-not [string]::IsNullOrWhiteSpace($PreferredDir)) {
        & $addCandidate (Join-Path $PreferredDir.Trim().TrimEnd('\') 'node.exe')
    }
    foreach ($nc in @(Get-Command 'node.exe' -All -ErrorAction SilentlyContinue)) {
        if ($nc -and $nc.Source) { & $addCandidate ([string]$nc.Source) }
    }
    if ($env:LOCALAPPDATA) { & $addCandidate (Join-Path (Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') 'nodejs') 'node.exe') }
    if ($env:ProgramFiles) { & $addCandidate (Join-Path (Join-Path $env:ProgramFiles 'nodejs') 'node.exe') }
    $pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    if ($pf86) { & $addCandidate (Join-Path (Join-Path $pf86 'nodejs') 'node.exe') }

    $comSpec = if ($env:ComSpec -and (Test-Path -LiteralPath $env:ComSpec -PathType Leaf)) {
        $env:ComSpec
    } else {
        Join-Path (Join-Path $env:SystemRoot 'System32') 'cmd.exe'
    }

    foreach ($nodeSrc in $candidates) {
        $dir = [IO.Path]::GetDirectoryName($nodeSrc)
        $npmSrc = Join-Path $dir 'npm.cmd'
        if (-not (Test-Path -LiteralPath $npmSrc -PathType Leaf)) {
            $altNpm = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
            if (-not $altNpm -or -not (Test-Path -LiteralPath $altNpm.Source -PathType Leaf)) {
                if ($null -ne $Diagnostics) { [void]$Diagnostics.Add("$nodeSrc skipped: npm.cmd not found.") }
                continue
            }
            $npmSrc = [string]$altNpm.Source
        }
        if ($npmSrc.Contains('"')) {
            if ($null -ne $Diagnostics) { [void]$Diagnostics.Add("$npmSrc skipped: path contains quotes.") }
            continue
        }

        # Use Process directly (never pipe native commands into Select-Object -First 1 in PS 5.1, which corrupts LASTEXITCODE).
        $nodeRes = Invoke-ProcessCapture -FilePath $nodeSrc -Arguments '-v' -PrependPath $dir -TimeoutMs 30000
        if (-not $nodeRes.Ok) {
            if ($null -ne $Diagnostics) { [void]$Diagnostics.Add((Format-ProcessFailure -Label $nodeSrc -Result $nodeRes)) }
            continue
        }
        $nodeVer = Get-VersionFromOutput -Text $nodeRes.StdOut
        if ([string]::IsNullOrWhiteSpace($nodeVer)) {
            if ($null -ne $Diagnostics) { [void]$Diagnostics.Add("$nodeSrc -v returned empty output.") }
            continue
        }

        $npmArgs = '/d /s /c ""' + $npmSrc + '" -v"'
        $npmRes = Invoke-ProcessCapture -FilePath $comSpec -Arguments $npmArgs -PrependPath $dir -TimeoutMs 30000
        if (-not $npmRes.Ok) {
            if ($null -ne $Diagnostics) { [void]$Diagnostics.Add((Format-ProcessFailure -Label $npmSrc -Result $npmRes)) }
            continue
        }
        $npmVer = Get-VersionFromOutput -Text $npmRes.StdOut
        if ([string]::IsNullOrWhiteSpace($npmVer)) {
            if ($null -ne $Diagnostics) { [void]$Diagnostics.Add("$npmSrc -v returned empty output.") }
            continue
        }

        Refresh-SessionPath -PreferredDir $dir
        return @{
            NodePath    = $nodeSrc
            NpmPath     = $npmSrc
            NodeDir     = $dir
            NodeVersion = $nodeVer
            NpmVersion  = $npmVer
        }
    }
    return $null
}

function Get-NodeArch {
    $raw = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if (-not $raw) { return 'x64' }
    switch ($raw.ToUpperInvariant()) {
        'ARM64' { return 'arm64' }
        'AMD64' { return 'x64' }
        default { return 'x86' }
    }
}

function Test-PendingWindowsReboot {
    $keys = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending',
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired'
    )
    foreach ($k in $keys) {
        if (Test-Path -LiteralPath $k) { return $true }
    }
    return $false
}

function Get-NodeLtsRelease {
    Enable-Tls12
    Write-Host '  Checking latest Node.js LTS release from https://nodejs.org ...'
    $index = Invoke-RestMethod -UseBasicParsing -Uri 'https://nodejs.org/dist/index.json' -TimeoutSec 30
    $arch = Get-NodeArch

    $selectLts = {
        param([string]$TargetArch)
        return ($index | Where-Object {
            ($_.lts -is [string]) -and ($_.lts.Trim().Length -gt 0) -and ($_.version -match '^v\d+\.\d+\.\d+$') -and (
                (@($_.files) -contains ("win-$TargetArch-zip")) -or (@($_.files) -contains ("win-$TargetArch-msi"))
            )
        } | Select-Object -First 1)
    }

    $lts = & $selectLts $arch
    if (-not $lts -and $arch -eq 'arm64') {
        $arch = 'x64'
        $lts = & $selectLts $arch
    }
    if (-not $lts) {
        throw "Could not find a Node.js LTS release for Windows ($arch)."
    }

    $ver = [string]$lts.version
    $baseUrl = "https://nodejs.org/dist/$ver"
    $shaUrl = "$baseUrl/SHASUMS256.txt"
    Write-Host "  Fetching SHASUMS256.txt for Node.js $ver ($arch) ..."
    $shaResp = Invoke-WebRequest -UseBasicParsing -Uri $shaUrl -TimeoutSec 30
    $shaText = if ($shaResp.Content -is [byte[]]) { [Text.Encoding]::ASCII.GetString($shaResp.Content) } else { [string]$shaResp.Content }

    $hashes = @{}
    foreach ($line in ($shaText -split "\r?\n")) {
        if ($line -match '^\s*([a-fA-F0-9]{64})\s+\*?([A-Za-z0-9._/-]+)\s*$') {
            $hashes[$Matches[2]] = $Matches[1].ToLowerInvariant()
        }
    }

    return @{
        Version = $ver
        Arch    = $arch
        BaseUrl = $baseUrl
        Hashes  = $hashes
    }
}

function Get-MsiFailureSummary {
    param([string]$LogPath)
    if (-not (Test-Path -LiteralPath $LogPath -PathType Leaf)) { return @() }
    $lines = @(Get-Content -LiteralPath $LogPath -ErrorAction SilentlyContinue)
    if ($lines.Count -eq 0) { return @() }
    $hits = New-Object System.Collections.Generic.List[string]
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match 'Return value 3|Error \d{4}:|Product: .* -- Installation failed') {
            $start = [Math]::Max(0, $i - 2)
            for ($j = $start; $j -le $i; $j++) {
                $txt = $lines[$j].Trim()
                if ($txt.Length -gt 0 -and -not $hits.Contains($txt)) {
                    [void]$hits.Add($txt)
                }
            }
            if ($hits.Count -ge 10) { break }
        }
    }
    return $hits.ToArray()
}

function Install-NodeWithMsi {
    param([hashtable]$Release, [string]$InstallDir)
    $ver = $Release.Version
    $arch = $Release.Arch
    $msiName = "node-$ver-$arch.msi"
    if ($msiName -notmatch '^node-v\d+\.\d+\.\d+-(x64|arm64|x86)\.msi$') {
        return @{ Ok = $false; ExitCode = -1; Reason = 'Unexpected MSI filename.' }
    }
    if (-not $Release.Hashes.ContainsKey($msiName)) {
        return @{ Ok = $false; ExitCode = -1; Reason = "No MSI entry for $msiName in SHASUMS256.txt." }
    }
    $expectedHash = $Release.Hashes[$msiName]
    $msiUrl = "$($Release.BaseUrl)/$msiName"

    # Stage MSI in Windows\Temp when elevated so the SYSTEM Windows Installer service can always read it.
    $sysTemp = if ($env:SystemRoot) { Join-Path $env:SystemRoot 'Temp' } else { '' }
    $stageRoot = if ((Test-IsAdministrator) -and $sysTemp -and (Test-Path -LiteralPath $sysTemp -PathType Container)) { $sysTemp } else { $env:TEMP }
    $msiPath = Join-Path $stageRoot ("wizz-nodejs-$ver-$arch-" + [guid]::NewGuid().ToString('N') + '.msi')
    $logPath = Join-Path $InstallDir 'nodejs-msi-install.log'
    Assert-NotReparsePoint -PathToCheck $logPath

    $prevProgress = $ProgressPreference
    $succeeded = $false
    try {
        Write-Host "  Downloading $msiName ..."
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $msiUrl -OutFile $msiPath -TimeoutSec 180
        $ProgressPreference = $prevProgress

        Write-Host '  Verifying MSI SHA-256 checksum ...'
        $actualHash = (Get-FileHash -LiteralPath $msiPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            throw 'Downloaded Node.js MSI checksum mismatch. Aborting installation.'
        }

        Write-Host '  Verifying MSI digital signature ...'
        $sig = Get-AuthenticodeSignature -LiteralPath $msiPath
        if ($sig.Status -ne 'Valid') {
            return @{ Ok = $false; ExitCode = -1; Reason = "MSI digital signature status is $($sig.Status)." }
        }

        Write-Host '  Running Node.js MSI installer...'
        $msiArgs = @('/i', ('"' + $msiPath + '"'), '/passive', '/norestart', '/l*v', ('"' + $logPath + '"'))
        try {
            if (Test-IsAdministrator) {
                $proc = Start-Process -FilePath 'msiexec.exe' -ArgumentList $msiArgs -Wait -PassThru
            } else {
                $proc = Start-Process -FilePath 'msiexec.exe' -ArgumentList $msiArgs -Verb RunAs -Wait -PassThru
            }
        } catch [System.ComponentModel.Win32Exception] {
            if ($_.Exception.NativeErrorCode -eq 1223) {
                $script:UserCancelled = $true
                throw 'Node.js installation was cancelled at the administrator prompt.'
            }
            throw
        }

        if ($proc.ExitCode -eq 0 -or $proc.ExitCode -eq 3010) {
            $succeeded = $true
            if ($proc.ExitCode -eq 3010) {
                Write-Host '  [NOTE] Windows indicated a restart may be needed to finish updating PATH.' -ForegroundColor Yellow
            }
            return @{ Ok = $true; ExitCode = $proc.ExitCode }
        }
        if ($proc.ExitCode -eq 1602) {
            $script:UserCancelled = $true
            throw 'Node.js MSI installation was cancelled.'
        }

        $details = Get-MsiFailureSummary -LogPath $logPath
        return @{
            Ok       = $false
            ExitCode = $proc.ExitCode
            Reason   = "MSI installer exited with code $($proc.ExitCode)."
            LogPath  = $logPath
            Details  = $details
        }
    } finally {
        $ProgressPreference = $prevProgress
        if (Test-Path -LiteralPath $msiPath) {
            Remove-Item -LiteralPath $msiPath -Force -ErrorAction SilentlyContinue
        }
        if ($succeeded -and (Test-Path -LiteralPath $logPath)) {
            Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Install-NodeWithZip {
    param([hashtable]$Release, [string]$InstallDir)
    $ver = $Release.Version
    $arch = $Release.Arch
    $zipName = "node-$ver-win-$arch.zip"
    if ($zipName -notmatch '^node-v\d+\.\d+\.\d+-win-(x64|arm64|x86)\.zip$') {
        throw 'Unexpected Node.js ZIP filename.'
    }
    if (-not $Release.Hashes.ContainsKey($zipName)) {
        throw "Checksum entry for $zipName was not found in SHASUMS256.txt."
    }
    $expectedHash = $Release.Hashes[$zipName]
    $zipUrl = "$($Release.BaseUrl)/$zipName"

    Enable-Tls12
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $candidateTargets = New-Object System.Collections.Generic.List[string]
    if ($env:LOCALAPPDATA) {
        [void]$candidateTargets.Add((Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') 'nodejs'))
    }
    [void]$candidateTargets.Add((Join-Path $InstallDir 'nodejs'))

    $zipPath = Join-Path $env:TEMP ("wizz-nodejs-$ver-win-$arch-" + [guid]::NewGuid().ToString('N') + '.zip')
    $stageDir = $null
    $prevProgress = $ProgressPreference
    try {
        Write-Host "  Downloading $zipName ..."
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $zipUrl -OutFile $zipPath -TimeoutSec 180
        $ProgressPreference = $prevProgress

        Write-Host '  Verifying ZIP SHA-256 checksum ...'
        $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            throw 'Downloaded Node.js ZIP checksum mismatch. Aborting installation.'
        }

        $chosenTarget = $null
        foreach ($cand in $candidateTargets) {
            try {
                $parent = [IO.Path]::GetDirectoryName($cand)
                if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
                    [void][IO.Directory]::CreateDirectory($parent)
                }
                if (Test-Path -LiteralPath $cand) {
                    Assert-NotReparsePoint -PathToCheck $cand
                }
                $chosenTarget = $cand
                break
            } catch {
                continue
            }
        }
        if (-not $chosenTarget) {
            throw 'Could not prepare a writable folder for Node.js.'
        }

        $parentDir = [IO.Path]::GetDirectoryName($chosenTarget)
        $stageDir = Join-Path $parentDir ('nodejs-stage-' + [guid]::NewGuid().ToString('N'))
        [void][IO.Directory]::CreateDirectory($stageDir)
        $stageFull = [IO.Path]::GetFullPath($stageDir)
        $stagePrefix = $stageFull.TrimEnd('\') + '\'

        Write-Host "  Extracting $zipName (this takes a few seconds) ..."
        $extracted = 0
        $maxFiles = 25000
        $maxFileBytes = 209715200
        $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
        try {
            foreach ($entry in $zip.Entries) {
                $entryName = $entry.FullName.Replace('\', '/')
                if ($entryName -notmatch '^[^/]+/(.+)$') { continue }
                $rel = $Matches[1]
                if ([string]::IsNullOrEmpty($rel)) { continue }
                $isDir = $rel.EndsWith('/')
                $relClean = $rel.TrimEnd('/')
                if ([string]::IsNullOrEmpty($relClean)) { continue }
                if ($relClean.StartsWith('/') -or $relClean.Contains(':')) {
                    throw "Refusing unsafe Node.js archive path: $entryName"
                }
                $segments = $relClean -split '/'
                foreach ($seg in $segments) {
                    if ($seg -eq '' -or $seg -eq '.' -or $seg -eq '..') {
                        throw "Refusing unsafe Node.js archive path: $entryName"
                    }
                }
                $destRel = ($segments -join '\')
                $destFull = [IO.Path]::GetFullPath((Join-Path $stageFull $destRel))
                if (-not $destFull.StartsWith($stagePrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                    throw "Refusing Node.js archive entry outside staging folder: $entryName"
                }
                if ($isDir) {
                    if (-not (Test-Path -LiteralPath $destFull -PathType Container)) {
                        [void][IO.Directory]::CreateDirectory($destFull)
                    }
                    continue
                }
                if ($entry.Length -gt $maxFileBytes) {
                    throw "Refusing Node.js archive entry larger than 200 MB: $entryName"
                }
                if ($extracted -ge $maxFiles) {
                    throw 'Node.js archive exceeded file count limit.'
                }
                $ep = [IO.Path]::GetDirectoryName($destFull)
                if ($ep -and -not (Test-Path -LiteralPath $ep -PathType Container)) {
                    [void][IO.Directory]::CreateDirectory($ep)
                }
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destFull, $true)
                $extracted += 1
            }
        } finally {
            $zip.Dispose()
        }

        $stagedNode = Join-Path $stageDir 'node.exe'
        $stagedNpm = Join-Path $stageDir 'npm.cmd'
        if (-not (Test-Path -LiteralPath $stagedNode -PathType Leaf) -or -not (Test-Path -LiteralPath $stagedNpm -PathType Leaf)) {
            throw 'Extracted Node.js ZIP is missing node.exe or npm.cmd.'
        }

        Write-Host '  Verifying extracted node.exe signature ...'
        $sig = Get-AuthenticodeSignature -LiteralPath $stagedNode
        if ($sig.Status -eq 'HashMismatch' -or $sig.Status -eq 'NotTrusted' -or $sig.Status -eq 'Revoked') {
            throw "Extracted node.exe signature failed verification ($($sig.Status))."
        }
        if ($sig.Status -ne 'Valid') {
            Write-Host "  [NOTE] Authenticode check returned $($sig.Status), but ZIP SHA-256 matched nodejs.org." -ForegroundColor Yellow
        }

        $finalDir = $chosenTarget
        if (Test-Path -LiteralPath $finalDir) {
            try {
                Remove-Item -LiteralPath $finalDir -Recurse -Force -ErrorAction Stop
            } catch {
                $altDir = Join-Path $InstallDir 'nodejs'
                if ($altDir.Equals($finalDir, [System.StringComparison]::OrdinalIgnoreCase)) {
                    throw "Existing folder '$finalDir' is locked. Close any running Node.js windows and retry."
                }
                Write-Host "  [NOTE] $finalDir is in use; installing into $altDir instead." -ForegroundColor Yellow
                if (Test-Path -LiteralPath $altDir) {
                    Assert-NotReparsePoint -PathToCheck $altDir
                    Remove-Item -LiteralPath $altDir -Recurse -Force -ErrorAction Stop
                }
                $finalDir = $altDir
            }
        }

        $stageVol = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($stageDir))
        $finalVol = [IO.Path]::GetPathRoot([IO.Path]::GetFullPath($finalDir))
        if ($stageVol -and $finalVol -and $stageVol.Equals($finalVol, [System.StringComparison]::OrdinalIgnoreCase)) {
            [IO.Directory]::Move($stageDir, $finalDir)
            $stageDir = $null
        } else {
            Copy-Item -LiteralPath $stageDir -Destination $finalDir -Recurse -Force
        }

        Add-PersistentUserPath -DirToAdd $finalDir
        if ($env:APPDATA) {
            $npmBin = Join-Path $env:APPDATA 'npm'
            if (-not (Test-Path -LiteralPath $npmBin -PathType Container)) {
                try { [void][IO.Directory]::CreateDirectory($npmBin) } catch {}
            }
            Add-PersistentUserPath -DirToAdd $npmBin
        }

        Write-Host "  Extracted $extracted files to: $finalDir" -ForegroundColor Green
        return $finalDir
    } finally {
        $ProgressPreference = $prevProgress
        if (Test-Path -LiteralPath $zipPath) {
            Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
        }
        if ($stageDir -and (Test-Path -LiteralPath $stageDir)) {
            Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Ensure-NodeJs {
    param([string]$InstallDir)
    Write-Host '[1/5] Checking Node.js installation...' -ForegroundColor Cyan
    $localNodeDir = Join-Path $InstallDir 'nodejs'
    $initDiag = New-Object System.Collections.Generic.List[string]
    $info = Find-NodeToolchain -PreferredDir $localNodeDir -Diagnostics $initDiag
    if ($info) {
        Write-Host "  Already installed: Node $($info.NodeVersion) (npm $($info.NpmVersion)) at $($info.NodeDir)" -ForegroundColor Green
        return $info
    }
    foreach ($dm in $initDiag) {
        Write-Host "  [NOTE] Existing Node check skipped: $dm" -ForegroundColor DarkYellow
    }

    $winget = Get-Command 'winget.exe' -ErrorAction SilentlyContinue
    if ($winget) {
        Write-Host '  Node.js not found. Installing Node.js LTS via winget...'
        $script:NodeInstallAttempted = $true
        try {
            & $winget.Source install --id OpenJS.NodeJS.LTS --exact --source winget --accept-package-agreements --accept-source-agreements --silent
        } catch {
            Write-Host '  winget returned an error; falling back to official nodejs.org installer.' -ForegroundColor Yellow
        }
        $info = Find-NodeToolchain -PreferredDir $localNodeDir
        if (-not $info) {
            Start-Sleep -Seconds 2
            $wingetDiag = New-Object System.Collections.Generic.List[string]
            $info = Find-NodeToolchain -PreferredDir $localNodeDir -Diagnostics $wingetDiag
            foreach ($dm in $wingetDiag) {
                Write-Host "  [NOTE] Post-winget Node check: $dm" -ForegroundColor DarkYellow
            }
        }
        if ($info) {
            Write-Host "  Installed: Node $($info.NodeVersion) (npm $($info.NpmVersion)) at $($info.NodeDir)" -ForegroundColor Green
            return $info
        }
        Write-Host '  winget did not complete the installation; trying official nodejs.org MSI...' -ForegroundColor Yellow
    } else {
        Write-Host '  Node.js not found and winget is unavailable. Using official nodejs.org installer...'
    }

    $release = Get-NodeLtsRelease
    $script:NodeInstallAttempted = $true
    $msiRes = Install-NodeWithMsi -Release $release -InstallDir $InstallDir
    if ($msiRes.Ok) {
        $info = Find-NodeToolchain -PreferredDir $localNodeDir
        if (-not $info) {
            Start-Sleep -Seconds 2
            $msiDiag = New-Object System.Collections.Generic.List[string]
            $info = Find-NodeToolchain -PreferredDir $localNodeDir -Diagnostics $msiDiag
            foreach ($dm in $msiDiag) {
                Write-Host "  [NOTE] Post-MSI Node check: $dm" -ForegroundColor DarkYellow
            }
        }
        if ($info) {
            Write-Host "  Installed: Node $($info.NodeVersion) (npm $($info.NpmVersion)) at $($info.NodeDir)" -ForegroundColor Green
            return $info
        }
        Write-Host '  MSI finished without adding a working node.exe to PATH; trying official ZIP fallback...' -ForegroundColor Yellow
    } else {
        Write-Host "  [WARN] $($msiRes.Reason)" -ForegroundColor Yellow
        if ($msiRes.Details -and $msiRes.Details.Count -gt 0) {
            foreach ($dl in $msiRes.Details) {
                Write-Host "         $dl" -ForegroundColor DarkYellow
            }
        }
        if ($msiRes.LogPath) {
            Write-Host "         Full MSI log saved at: $($msiRes.LogPath)" -ForegroundColor Yellow
        }
        if (Test-PendingWindowsReboot) {
            Write-Host '         (Windows reports a pending restart, which often causes MSI error 1603.)' -ForegroundColor Yellow
        }
        $runningNode = @(Get-Process -Name 'node' -ErrorAction SilentlyContinue)
        if ($runningNode.Count -gt 0) {
            Write-Host '         (A node.exe process is currently running and may have locked files.)' -ForegroundColor Yellow
        }
        Write-Host '  Falling back to official verified Node.js ZIP (bypasses Windows Installer)...' -ForegroundColor Cyan
    }

    $zipNodeDir = Install-NodeWithZip -Release $release -InstallDir $InstallDir
    $zipDiag = New-Object System.Collections.Generic.List[string]
    $info = Find-NodeToolchain -PreferredDir $zipNodeDir -Diagnostics $zipDiag
    if (-not $info) {
        Start-Sleep -Seconds 2
        $zipDiag.Clear()
        $info = Find-NodeToolchain -PreferredDir $zipNodeDir -Diagnostics $zipDiag
    }
    if (-not $info) {
        foreach ($dm in $zipDiag) {
            Write-Host "  [DIAG] $dm" -ForegroundColor DarkYellow
        }
        $firstReason = if ($zipDiag.Count -gt 0) { ' Reason: ' + $zipDiag[0] } else { '' }
        throw "Node.js ZIP was extracted to '$zipNodeDir', but node.exe/npm.cmd failed to run.$firstReason"
    }
    Write-Host "  Installed: Node $($info.NodeVersion) (npm $($info.NpmVersion)) at $($info.NodeDir)" -ForegroundColor Green
    return $info
}

function Assert-NotReparsePoint {
    param([string]$PathToCheck)
    $item = Get-Item -LiteralPath $PathToCheck -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Refusing to overwrite symbolic link or junction: $PathToCheck"
    }
}

function Download-RepoViaZip {
    param(
        [string]$Owner,
        [string]$Repo,
        [string]$Branch,
        [string]$Subdir,
        [string]$TargetDir,
        [string]$SelfPsFull
    )
    Enable-Tls12
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $zipUrl = "https://github.com/$Owner/$Repo/archive/refs/heads/$Branch.zip"
    $zipPath = Join-Path $env:TEMP ("wizz-repo-" + [guid]::NewGuid().ToString('N') + '.zip')
    $targetFull = [IO.Path]::GetFullPath($TargetDir)
    $targetPrefix = $targetFull.TrimEnd('\') + '\'
    if ([string]::IsNullOrEmpty($Subdir)) {
        $pattern = '^[^/]+/(.+)$'
    } else {
        $pattern = '^[^/]+/' + [regex]::Escape($Subdir) + '/(.+)$'
    }

    $maxFiles = 5000
    $maxFileBytes = 209715200
    $extracted = 0
    $prevProgress = $ProgressPreference
    try {
        Write-Host "  Fetching archive: $zipUrl"
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $zipUrl -OutFile $zipPath -MaximumRedirection 5 -TimeoutSec 120 -Headers @{ 'User-Agent' = 'WizzSignerSetup/2.0' }
        $ProgressPreference = $prevProgress

        if (-not (Test-Path -LiteralPath $zipPath -PathType Leaf)) {
            throw 'Repository archive was not saved.'
        }

        $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
        try {
            foreach ($entry in $zip.Entries) {
                $entryName = $entry.FullName.Replace('\', '/')
                if ($entryName -notmatch $pattern) { continue }
                $rel = $Matches[1]
                if ([string]::IsNullOrEmpty($rel)) { continue }
                $isDir = $rel.EndsWith('/')
                $relClean = $rel.TrimEnd('/')
                if ([string]::IsNullOrEmpty($relClean)) { continue }
                if ($relClean.StartsWith('/') -or $relClean.Contains(':')) {
                    throw "Refusing unsafe archive path: $entryName"
                }

                $segments = $relClean -split '/'
                foreach ($seg in $segments) {
                    if ($seg -eq '' -or $seg -eq '.' -or $seg -eq '..') {
                        throw "Refusing unsafe archive path: $entryName"
                    }
                }

                $destRel = ($segments -join '\')
                $destFull = [IO.Path]::GetFullPath((Join-Path $targetFull $destRel))
                if (-not $destFull.StartsWith($targetPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                    throw "Refusing archive entry outside install folder: $entryName"
                }

                if ($isDir) {
                    if (-not (Test-Path -LiteralPath $destFull -PathType Container)) {
                        [void][IO.Directory]::CreateDirectory($destFull)
                    }
                    continue
                }

                if ($entry.Length -gt $maxFileBytes) {
                    throw "Refusing archive entry larger than 200 MB: $entryName"
                }
                if ($extracted -ge $maxFiles) {
                    throw 'Archive contains too many files (limit 5000).'
                }
                if ($SelfPsFull -and $destFull.Equals($SelfPsFull, [System.StringComparison]::OrdinalIgnoreCase)) {
                    continue
                }

                Assert-NotReparsePoint -PathToCheck $destFull
                $parent = [IO.Path]::GetDirectoryName($destFull)
                if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
                    [void][IO.Directory]::CreateDirectory($parent)
                }

                try {
                    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destFull, $true)
                } catch [System.IO.IOException] {
                    throw "Could not write '$destFull' ($($_.Exception.Message)). Close any running signer window (Ctrl+C) and try again."
                }
                Write-Host "    + $destRel"
                $extracted += 1
            }
        } finally {
            $zip.Dispose()
        }
    } finally {
        $ProgressPreference = $prevProgress
        if (Test-Path -LiteralPath $zipPath) {
            Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
        }
    }

    if ($extracted -eq 0) {
        $label = if ($Subdir) { "'$Subdir'" } else { 'root' }
        throw "No files were found under the $label folder in the repository archive."
    }
    return $extracted
}

function Download-RepoViaGit {
    param(
        [string]$Owner,
        [string]$Repo,
        [string]$Branch,
        [string]$Subdir,
        [string]$TargetDir,
        [string]$SelfPsFull
    )
    $gitCmd = Get-Command 'git.exe' -ErrorAction SilentlyContinue
    if (-not $gitCmd) {
        throw 'git.exe is not installed for fallback download.'
    }

    $repoUrl = "https://github.com/$Owner/$Repo.git"
    $gitTmp = Join-Path $env:TEMP ("wizz-git-" + [guid]::NewGuid().ToString('N'))
    $targetFull = [IO.Path]::GetFullPath($TargetDir)
    $targetPrefix = $targetFull.TrimEnd('\') + '\'
    $copied = 0
    try {
        Write-Host "  Cloning via git: $repoUrl ($Branch)"
        $cloned = $false
        if (-not [string]::IsNullOrEmpty($Subdir)) {
            & $gitCmd.Source clone --depth 1 --branch $Branch --single-branch --filter=blob:none --sparse $repoUrl $gitTmp
            if ($LASTEXITCODE -eq 0) {
                & $gitCmd.Source -C $gitTmp sparse-checkout set $Subdir
                if ($LASTEXITCODE -eq 0) { $cloned = $true }
            }
            if (-not $cloned -and (Test-Path -LiteralPath $gitTmp)) {
                Remove-Item -LiteralPath $gitTmp -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
        if (-not $cloned) {
            & $gitCmd.Source clone --depth 1 --branch $Branch --single-branch $repoUrl $gitTmp
            if ($LASTEXITCODE -ne 0) {
                throw "git clone failed with exit code $LASTEXITCODE."
            }
        }

        $srcRoot = if ([string]::IsNullOrEmpty($Subdir)) { $gitTmp } else { Join-Path $gitTmp ($Subdir.Replace('/', '\')) }
        if (-not (Test-Path -LiteralPath $srcRoot -PathType Container)) {
            throw "Folder '$Subdir' was not found in the cloned repository."
        }
        $srcRootFull = [IO.Path]::GetFullPath($srcRoot).TrimEnd('\') + '\'
        $items = Get-ChildItem -LiteralPath $srcRoot -Recurse -Force
        foreach ($item in $items) {
            if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            $itemFull = [IO.Path]::GetFullPath($item.FullName)
            if (-not $itemFull.StartsWith($srcRootFull, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
            $rel = $itemFull.Substring($srcRootFull.Length)
            if ($rel -eq '.git' -or $rel.StartsWith('.git\')) { continue }
            $destFull = [IO.Path]::GetFullPath((Join-Path $targetFull $rel))
            if (-not $destFull.StartsWith($targetPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                throw "Refusing file outside install folder: $rel"
            }
            if ($item.PSIsContainer) {
                if (-not (Test-Path -LiteralPath $destFull -PathType Container)) {
                    [void][IO.Directory]::CreateDirectory($destFull)
                }
                continue
            }
            if ($SelfPsFull -and $destFull.Equals($SelfPsFull, [System.StringComparison]::OrdinalIgnoreCase)) {
                continue
            }
            Assert-NotReparsePoint -PathToCheck $destFull
            $parent = [IO.Path]::GetDirectoryName($destFull)
            if ($parent -and -not (Test-Path -LiteralPath $parent -PathType Container)) {
                [void][IO.Directory]::CreateDirectory($parent)
            }
            Copy-Item -LiteralPath $itemFull -Destination $destFull -Force
            Write-Host "    + $rel"
            $copied += 1
        }
    } finally {
        if (Test-Path -LiteralPath $gitTmp) {
            Remove-Item -LiteralPath $gitTmp -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    if ($copied -eq 0) {
        throw 'No files were copied from the repository.'
    }
    return $copied
}

function Download-RepoFiles {
    param(
        [string]$Owner,
        [string]$Repo,
        [string]$Branch,
        [string]$Subdir,
        [string]$TargetDir
    )
    if ($Owner -notmatch '^[A-Za-z0-9._-]+$') { throw 'Invalid REPO_OWNER setting.' }
    if ($Repo -notmatch '^[A-Za-z0-9._-]+$') { throw 'Invalid REPO_NAME setting.' }
    if ($Branch -notmatch '^[A-Za-z0-9._/-]+$' -or $Branch.Contains('..')) { throw 'Invalid REPO_BRANCH setting.' }
    $cleanSubdir = if ($Subdir) { $Subdir.Replace('\', '/').Trim('/') } else { '' }
    if ($cleanSubdir -and ($cleanSubdir -notmatch '^[A-Za-z0-9._/-]+$' -or ($cleanSubdir -split '/' -contains '..'))) {
        throw 'Invalid REPO_SUBDIR setting.'
    }

    $displaySource = if ($cleanSubdir) { "$Owner/$Repo/tree/$Branch/$cleanSubdir" } else { "$Owner/$Repo ($Branch)" }
    Write-Host "[2/5] Downloading $displaySource ..." -ForegroundColor Cyan

    if (-not (Test-Path -LiteralPath $TargetDir -PathType Container)) {
        [void][IO.Directory]::CreateDirectory($TargetDir)
    }

    $selfPsFull = if ($PSCommandPath) { [IO.Path]::GetFullPath($PSCommandPath) } else { '' }
    try {
        $count = Download-RepoViaZip -Owner $Owner -Repo $Repo -Branch $Branch -Subdir $cleanSubdir -TargetDir $TargetDir -SelfPsFull $selfPsFull
        Write-Host "  Downloaded $count file(s) to: $TargetDir" -ForegroundColor Green
        return
    } catch {
        $zipErr = $_.Exception.Message
        if ($zipErr -like 'Could not write*' -or $zipErr -like 'Refusing*') {
            throw
        }
        Write-Host "  Archive download failed ($zipErr). Trying git fallback..." -ForegroundColor Yellow
    }

    $count = Download-RepoViaGit -Owner $Owner -Repo $Repo -Branch $Branch -Subdir $cleanSubdir -TargetDir $TargetDir -SelfPsFull $selfPsFull
    Write-Host "  Downloaded $count file(s) via git to: $TargetDir" -ForegroundColor Green
}

function Install-ProjectDependencies {
    param([string]$ProjectDir, [hashtable]$NodeInfo)
    Write-Host '[3/5] Installing dependencies and devDependencies...' -ForegroundColor Cyan
    $pkgPath = Join-Path $ProjectDir 'package.json'
    if (-not (Test-Path -LiteralPath $pkgPath -PathType Leaf)) {
        throw "package.json was not found in $ProjectDir."
    }

    try {
        $pkg = Get-Content -LiteralPath $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $pkg.scripts -or -not ($pkg.scripts.PSObject.Properties.Name -contains 'dev')) {
            Write-Host '  [NOTE] package.json does not list a "dev" script; runner will still call npm run dev.' -ForegroundColor Yellow
        }
    } catch {
        Write-Host '  [NOTE] Could not inspect package.json scripts; continuing with npm install.' -ForegroundColor Yellow
    }

    if ($NodeInfo -and $NodeInfo.NodeDir) {
        Refresh-SessionPath -PreferredDir $NodeInfo.NodeDir
    }

    $hadNodeEnv = Test-Path Env:\NODE_ENV
    $prevNodeEnv = if ($hadNodeEnv) { $env:NODE_ENV } else { $null }
    Push-Location -LiteralPath $ProjectDir
    try {
        # Clear NODE_ENV and pass --include=dev so devDependencies are always installed.
        if ($hadNodeEnv) { Remove-Item Env:\NODE_ENV -ErrorAction SilentlyContinue }
        & $NodeInfo.NpmPath install --include=dev
        if ($LASTEXITCODE -ne 0) {
            throw "npm install --include=dev failed with exit code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
        if ($hadNodeEnv) {
            $env:NODE_ENV = $prevNodeEnv
        }
    }
    Write-Host '  Dependencies and devDependencies installed.' -ForegroundColor Green
}

function Test-PrivateIPv4 {
    param([string]$IpText)
    if ([string]::IsNullOrWhiteSpace($IpText)) { return $false }
    if ($IpText -notmatch '^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$') { return $false }
    $a = [int]$Matches[1]
    $b = [int]$Matches[2]
    $c = [int]$Matches[3]
    $d = [int]$Matches[4]
    if ($a -gt 255 -or $b -gt 255 -or $c -gt 255 -or $d -gt 255) { return $false }
    if ($a -eq 10) { return $true }
    if ($a -eq 172 -and $b -ge 16 -and $b -le 31) { return $true }
    if ($a -eq 192 -and $b -eq 168) { return $true }
    return $false
}

function Test-CgnatOrPrivateIPv4 {
    param([string]$IpText)
    if (Test-PrivateIPv4 -IpText $IpText) { return $true }
    if ($IpText -match '^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$') {
        $b = [int]$Matches[1]
        if ($b -ge 64 -and $b -le 127) { return $true }
    }
    return $false
}

function Get-PreferredLanIp {
    $withGateway = New-Object System.Collections.Generic.List[string]
    $withoutGateway = New-Object System.Collections.Generic.List[string]
    try {
        $ifaces = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()
        foreach ($nic in $ifaces) {
            if ($nic.OperationalStatus -ne [System.Net.NetworkInformation.OperationalStatus]::Up) { continue }
            $ntype = [string]$nic.NetworkInterfaceType
            if ($ntype -eq 'Loopback' -or $ntype -eq 'Tunnel') { continue }
            $desc = ($nic.Name + ' ' + $nic.Description)
            if ($desc -match '(?i)vEthernet|Hyper-V|VirtualBox|VMware|WSL|Loopback|Teredo|isatap') { continue }
            $props = $nic.GetIPProperties()
            $hasGw = $false
            foreach ($gw in $props.GatewayAddresses) {
                if ($gw.Address -and $gw.Address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork) {
                    $gwStr = $gw.Address.IPAddressToString
                    if ($gwStr -and $gwStr -ne '0.0.0.0') { $hasGw = $true; break }
                }
            }
            foreach ($ua in $props.UnicastAddresses) {
                if (-not $ua.Address -or $ua.Address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) { continue }
                $ip = $ua.Address.IPAddressToString
                if (-not (Test-PrivateIPv4 -IpText $ip)) { continue }
                if ($hasGw) { [void]$withGateway.Add($ip) } else { [void]$withoutGateway.Add($ip) }
            }
        }
    } catch {
        return ''
    }

    $pool = if ($withGateway.Count -gt 0) { $withGateway.ToArray() } else { $withoutGateway.ToArray() }
    if ($pool.Length -eq 0) { return '' }
    $sorted = $pool | Sort-Object {
        if ($_.StartsWith('10.0.')) { 0 }
        elseif ($_.StartsWith('10.')) { 1 }
        elseif ($_.StartsWith('192.168.')) { 2 }
        else { 3 }
    }
    return [string]($sorted | Select-Object -First 1)
}

function Resolve-FirewallProfiles {
    param([string]$RawProfile)
    $allowed = @{
        'domain'  = 'Domain'
        'private' = 'Private'
        'public'  = 'Public'
        'any'     = 'Any'
    }
    $list = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($RawProfile)) {
        foreach ($part in ($RawProfile -split ',')) {
            $key = $part.Trim().ToLowerInvariant()
            if ($allowed.ContainsKey($key)) {
                $val = $allowed[$key]
                if ($val -eq 'Any') { return @('Any') }
                if (-not $list.Contains($val)) { [void]$list.Add($val) }
            }
        }
    }
    if ($list.Count -eq 0) { return @('Private', 'Domain') }
    return $list.ToArray()
}

function Configure-WindowsFirewall {
    param([int]$Port, [string[]]$Profiles)
    $ruleName = "Wizz Signer Bridge (TCP $Port)"
    $profileText = ($Profiles -join ', ')
    if (-not (Test-IsAdministrator)) {
        Write-Host '  [WARN] Not running as Administrator; skipped Windows Firewall rule.' -ForegroundColor Yellow
        return 'Skipped (not Administrator)'
    }

    $netSec = Get-Command 'New-NetFirewallRule' -ErrorAction SilentlyContinue
    if ($netSec) {
        $existing = @(Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)
        if ($existing.Count -gt 0) {
            $existing | Remove-NetFirewallRule -ErrorAction SilentlyContinue
        }
        [void](New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -Profile $Profiles -Enabled True -Description "Allow incoming TCP $Port for Wizz Signer Bridge")
    } else {
        $netshProf = ($Profiles -join ',').ToLowerInvariant()
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & netsh.exe advfirewall firewall delete rule "name=$ruleName" protocol=TCP "localport=$Port" >$null 2>&1
            & netsh.exe advfirewall firewall add rule "name=$ruleName" dir=in action=allow protocol=TCP "localport=$Port" "profile=$netshProf" >$null 2>&1
            $netshExit = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevEap
        }
        if ($netshExit -ne 0) {
            throw "netsh failed to create Windows Firewall rule (exit code $netshExit)."
        }
    }

    Write-Host "  Firewall : Allowed inbound TCP $Port ($profileText)" -ForegroundColor Green

    if (($Profiles -notcontains 'Any') -and ($Profiles -notcontains 'Public')) {
        $getProf = Get-Command 'Get-NetConnectionProfile' -ErrorAction SilentlyContinue
        if ($getProf) {
            $active = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { [string]$_.IPv4Connectivity -ne 'Disconnected' })
            if ($active.Count -gt 0 -and -not ($active | Where-Object { [string]$_.NetworkCategory -ne 'Public' })) {
                Write-Host '  [WARN] Your active Windows network is set to Public.' -ForegroundColor Yellow
                Write-Host '         Switch it to Private in Windows Settings (or set FIREWALL_PROFILE=Any) if phones on Wi-Fi cannot connect.' -ForegroundColor Yellow
            }
        }
    }
    return "Allowed TCP $Port ($profileText)"
}

function Read-SafeXmlDocument {
    param([string]$XmlText)
    $settings = New-Object System.Xml.XmlReaderSettings
    $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
    $settings.XmlResolver = $null
    $settings.MaxCharactersInDocument = 1048576
    $sr = New-Object System.IO.StringReader ($XmlText)
    $reader = [System.Xml.XmlReader]::Create($sr, $settings)
    try {
        $doc = New-Object System.Xml.XmlDocument
        $doc.XmlResolver = $null
        $doc.Load($reader)
        return $doc
    } finally {
        $reader.Dispose()
        $sr.Dispose()
    }
}

function Add-UpnpViaCom {
    param([int]$Port, [string]$LanIp)
    $upnp = $null
    $mappings = $null
    $check = $null
    try {
        $upnp = New-Object -ComObject HNetCfg.NATUPnP
        $mappings = $upnp.StaticPortMappingCollection
        if ($null -eq $mappings) {
            return @{ Ok = $false; Reason = 'Windows NATUPnP returned no active UPnP router mappings.' }
        }
        try { $mappings.Remove($Port, 'TCP') } catch {}
        [void]$mappings.Add($Port, 'TCP', $Port, $LanIp, $true, 'Wizz Signer Bridge')
        $check = $mappings.Item($Port, 'TCP')
        if ($check -and [string]$check.InternalClient -eq $LanIp) {
            return @{ Ok = $true; Method = 'NATUPnP'; ExternalIp = [string]$check.ExternalIPAddress }
        }
        return @{ Ok = $false; Reason = 'NATUPnP did not confirm the new port mapping.' }
    } catch {
        return @{ Ok = $false; Reason = $_.Exception.Message }
    } finally {
        if ($check) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($check) }
        if ($mappings) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($mappings) }
        if ($upnp) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($upnp) }
    }
}

function Add-UpnpViaSsdp {
    param([int]$Port, [string]$LanIp)
    $locations = New-Object System.Collections.Generic.List[string]
    $seenLoc = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    $udp = $null
    try {
        $localEp = New-Object System.Net.IPEndPoint ([Net.IPAddress]::Parse($LanIp), 0)
        $mcastEp = New-Object System.Net.IPEndPoint ([Net.IPAddress]::Parse('239.255.255.250'), 1900)
        $udp = New-Object System.Net.Sockets.UdpClient ($localEp)
        $udp.Client.ReceiveTimeout = 900

        $targets = @(
            'urn:schemas-upnp-org:device:InternetGatewayDevice:1',
            'urn:schemas-upnp-org:device:InternetGatewayDevice:2'
        )
        foreach ($st in $targets) {
            $req = "M-SEARCH * HTTP/1.1`r`nHOST: 239.255.255.250:1900`r`nMAN: `"ssdp:discover`"`r`nMX: 2`r`nST: $st`r`n`r`n"
            $bytes = [Text.Encoding]::ASCII.GetBytes($req)
            [void]$udp.Send($bytes, $bytes.Length, $mcastEp)
        }

        $deadline = [DateTime]::UtcNow.AddSeconds(2.5)
        $remoteEp = New-Object System.Net.IPEndPoint ([Net.IPAddress]::Any, 0)
        while ([DateTime]::UtcNow -lt $deadline -and $locations.Count -lt 5) {
            try {
                $respBytes = $udp.Receive([ref]$remoteEp)
                $respText = [Text.Encoding]::ASCII.GetString($respBytes)
                foreach ($line in ($respText -split "\r?\n")) {
                    if ($line -match '^(?i)LOCATION\s*:\s*(\S+)\s*$') {
                        $loc = $Matches[1].Trim()
                        if ($seenLoc.Add($loc)) { [void]$locations.Add($loc) }
                    }
                }
            } catch [System.Net.Sockets.SocketException] {
                break
            }
        }
    } catch {
        return @{ Ok = $false; Reason = $_.Exception.Message }
    } finally {
        if ($udp) { $udp.Close() }
    }

    if ($locations.Count -eq 0) {
        return @{ Ok = $false; Reason = 'No UPnP router responded to SSDP discovery (UPnP may be disabled on your router).' }
    }

    $lastReason = 'No UPnP WANIPConnection service accepted the mapping.'
    foreach ($loc in $locations) {
        $uri = $null
        if (-not [Uri]::TryCreate($loc, [UriKind]::Absolute, [ref]$uri)) { continue }
        if ($uri.Scheme -ne 'http' -and $uri.Scheme -ne 'https') { continue }
        # Only contact RFC1918 LAN router addresses (never localhost, link-local, or public IPs).
        if (-not (Test-PrivateIPv4 -IpText $uri.Host) -or $uri.Host -eq $LanIp) { continue }

        try {
            $descResp = Invoke-WebRequest -UseBasicParsing -Uri $uri.AbsoluteUri -TimeoutSec 5 -MaximumRedirection 0
            $descText = if ($descResp.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($descResp.Content) } else { [string]$descResp.Content }
            $doc = Read-SafeXmlDocument -XmlText $descText
        } catch {
            $lastReason = "Could not read router UPnP description ($($_.Exception.Message))."
            continue
        }

        $baseUri = $uri
        $urlBaseNode = $doc.SelectSingleNode('//*[local-name()="URLBase"]')
        if ($urlBaseNode -and -not [string]::IsNullOrWhiteSpace($urlBaseNode.InnerText)) {
            $candBase = $null
            if ([Uri]::TryCreate($urlBaseNode.InnerText.Trim(), [UriKind]::Absolute, [ref]$candBase)) {
                if ($candBase.Scheme -eq $uri.Scheme -and $candBase.Host -eq $uri.Host -and $candBase.Port -eq $uri.Port) {
                    $baseUri = $candBase
                }
            }
        }

        $services = $doc.SelectNodes('//*[local-name()="service"]')
        if (-not $services) { continue }
        foreach ($svc in $services) {
            $stNode = $svc.SelectSingleNode('*[local-name()="serviceType"]')
            $cuNode = $svc.SelectSingleNode('*[local-name()="controlURL"]')
            if (-not $stNode -or -not $cuNode) { continue }
            $svcType = $stNode.InnerText.Trim()
            if ($svcType -notmatch '^urn:schemas-upnp-org:service:(WANIPConnection|WANPPPConnection):[12]$') { continue }

            $ctrlUri = $null
            if (-not [Uri]::TryCreate($baseUri, $cuNode.InnerText.Trim(), [ref]$ctrlUri)) { continue }
            if ($ctrlUri.Scheme -ne $uri.Scheme -or $ctrlUri.Host -ne $uri.Host -or $ctrlUri.Port -ne $uri.Port) { continue }

            $soapBody = "<?xml version=`"1.0`"?>" +
                "<s:Envelope xmlns:s=`"http://schemas.xmlsoap.org/soap/envelope/`" s:encodingStyle=`"http://schemas.xmlsoap.org/soap/encoding/`">" +
                "<s:Body><u:AddPortMapping xmlns:u=`"$svcType`">" +
                "<NewRemoteHost></NewRemoteHost>" +
                "<NewExternalPort>$Port</NewExternalPort>" +
                "<NewProtocol>TCP</NewProtocol>" +
                "<NewInternalPort>$Port</NewInternalPort>" +
                "<NewInternalClient>$LanIp</NewInternalClient>" +
                "<NewEnabled>1</NewEnabled>" +
                "<NewPortMappingDescription>Wizz Signer Bridge</NewPortMappingDescription>" +
                "<NewLeaseDuration>0</NewLeaseDuration>" +
                "</u:AddPortMapping></s:Body></s:Envelope>"

            try {
                $soapHeaders = @{ 'SOAPACTION' = ('"' + $svcType + '#AddPortMapping"') }
                [void](Invoke-WebRequest -UseBasicParsing -Method Post -Uri $ctrlUri.AbsoluteUri -Headers $soapHeaders -ContentType 'text/xml; charset="utf-8"' -Body $soapBody -TimeoutSec 5 -MaximumRedirection 0)

                $extIp = ''
                try {
                    $ipBody = "<?xml version=`"1.0`"?><s:Envelope xmlns:s=`"http://schemas.xmlsoap.org/soap/envelope/`" s:encodingStyle=`"http://schemas.xmlsoap.org/soap/encoding/`"><s:Body><u:GetExternalIPAddress xmlns:u=`"$svcType`"></u:GetExternalIPAddress></s:Body></s:Envelope>"
                    $ipHeaders = @{ 'SOAPACTION' = ('"' + $svcType + '#GetExternalIPAddress"') }
                    $ipResp = Invoke-WebRequest -UseBasicParsing -Method Post -Uri $ctrlUri.AbsoluteUri -Headers $ipHeaders -ContentType 'text/xml; charset="utf-8"' -Body $ipBody -TimeoutSec 4 -MaximumRedirection 0
                    $ipText = if ($ipResp.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($ipResp.Content) } else { [string]$ipResp.Content }
                    $ipDoc = Read-SafeXmlDocument -XmlText $ipText
                    $extNode = $ipDoc.SelectSingleNode('//*[local-name()="NewExternalIPAddress"]')
                    if ($extNode) { $extIp = $extNode.InnerText.Trim() }
                } catch {}

                return @{ Ok = $true; Method = 'SSDP/UPnP'; ExternalIp = $extIp; RouterIp = $uri.Host }
            } catch {
                $lastReason = "Router ($($uri.Host)) rejected AddPortMapping ($($_.Exception.Message))."
            }
        }
    }

    return @{ Ok = $false; Reason = $lastReason }
}

function Show-PortForwardPopup {
    param([string]$Title, [string]$Message)
    if (-not [Environment]::UserInteractive) { return $null }

    $shell = $null
    try {
        $shell = New-Object -ComObject WScript.Shell
        # 4 = Yes/No, 64 = Information icon, 256 = default No, 4096 = SystemModal (stays above console)
        $choice = [int]$shell.Popup($Message, 0, $Title, 4420)
        if ($choice -eq 6) { return $true }
        if ($choice -eq 7) { return $false }
    } catch {
        # Fall through to WinForms MessageBox fallback
    } finally {
        if ($shell) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell) }
    }

    $owner = $null
    try {
        Add-Type -AssemblyName System.Windows.Forms
        $owner = New-Object System.Windows.Forms.Form
        $owner.TopMost = $true
        $res = [System.Windows.Forms.MessageBox]::Show(
            $owner,
            $Message,
            $Title,
            [System.Windows.Forms.MessageBoxButtons]::YesNo,
            [System.Windows.Forms.MessageBoxIcon]::Information,
            [System.Windows.Forms.MessageBoxDefaultButton]::Button2
        )
        if ($res -eq [System.Windows.Forms.DialogResult]::Yes) { return $true }
        if ($res -eq [System.Windows.Forms.DialogResult]::No) { return $false }
    } catch {
        return $null
    } finally {
        if ($owner) { $owner.Dispose() }
    }
    return $null
}

function Show-CompletionPopup {
    param([string]$Title, [string]$Message)
    if (-not [Environment]::UserInteractive) { return $false }

    $shell = $null
    try {
        $shell = New-Object -ComObject WScript.Shell
        # 0 = OK only, 64 = Information icon, 4096 = SystemModal (stays above console)
        $res = [int]$shell.Popup($Message, 0, $Title, 4160)
        if ($res -eq 1 -or $res -eq -1) { return $true }
    } catch {
        # Fall through to WinForms MessageBox fallback
    } finally {
        if ($shell) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell) }
    }

    $owner = $null
    try {
        Add-Type -AssemblyName System.Windows.Forms
        $owner = New-Object System.Windows.Forms.Form
        $owner.TopMost = $true
        [void][System.Windows.Forms.MessageBox]::Show(
            $owner,
            $Message,
            $Title,
            [System.Windows.Forms.MessageBoxButtons]::OK,
            [System.Windows.Forms.MessageBoxIcon]::Information
        )
        return $true
    } catch {
        return $false
    } finally {
        if ($owner) { $owner.Dispose() }
    }
}

function Configure-NetworkPort {
    param([int]$Port, [string[]]$Profiles, [string]$UpnpMode)
    Write-Host "[4/5] Configuring TCP port $Port..." -ForegroundColor Cyan
    $lanIp = Get-PreferredLanIp
    $fwStatus = Configure-WindowsFirewall -Port $Port -Profiles $Profiles
    if ($lanIp) {
        Write-Host "  LAN IP   : $lanIp (phones on Wi-Fi connect to http://${lanIp}:${Port}/sign)"
    } else {
        Write-Host '  [WARN] Could not detect a private LAN IPv4 address for this PC.' -ForegroundColor Yellow
    }

    $mode = if ($UpnpMode) { $UpnpMode.Trim().ToLowerInvariant() } else { 'ask' }
    $doUpnp = $false
    if ($mode -eq '0' -or $mode -eq 'false' -or $mode -eq 'no' -or $mode -eq 'off') {
        Write-Host '  UPnP     : Skipped (ENABLE_UPNP_FORWARD=0).'
        return @{ Firewall = $fwStatus; Upnp = 'Skipped'; LanIp = $lanIp }
    } elseif ($mode -eq '1' -or $mode -eq 'true' -or $mode -eq 'yes' -or $mode -eq 'on') {
        Write-Host "  [WARN] Router UPnP forwarding exposes TCP $Port externally, and the bridge has no login." -ForegroundColor Yellow
        $doUpnp = $true
    } else {
        if ($env:WIZZ_NO_PAUSE -eq '1') {
            Write-Host '  UPnP     : Skipped in non-interactive mode (set ENABLE_UPNP_FORWARD=1 to auto-forward).' -ForegroundColor Yellow
            return @{ Firewall = $fwStatus; Upnp = 'Skipped (non-interactive)'; LanIp = $lanIp }
        }
        $targetHint = if ($lanIp) { "$lanIp`:$Port" } else { "this PC:$Port" }
        $popupTitle = 'From Steven'
        $popupBody = "it is required to port forward this script as it needs to be connected to your browser`r`n`r`n" +
            "Forward external TCP port $Port -> $targetHint on your router via UPnP?`r`n" +
            "(Note: This opens port $Port outside your network and the bridge has no login. Phones on the same Wi-Fi only need the Windows Firewall rule above. Click No to stay local-network only.)"

        Write-Host ''
        Write-Host '  Waiting for your response in the "From Steven" popup window...' -ForegroundColor Cyan
        $popupChoice = Show-PortForwardPopup -Title $popupTitle -Message $popupBody
        if ($null -eq $popupChoice) {
            Write-Host '  [From Steven] it is required to port forward this script as it needs to be connected to your browser' -ForegroundColor Cyan
            Write-Host '  [NOTE] Phones on the same Wi-Fi only need the Windows Firewall rule above.' -ForegroundColor Cyan
            Write-Host "  [WARN] Router UPnP port forwarding opens TCP $Port outside your network, and" -ForegroundColor Yellow
            Write-Host '         the signer bridge has no login (tickets, records, and email endpoints).' -ForegroundColor Yellow
            $ans = Read-Host "  Forward external TCP $Port -> $targetHint on your router via UPnP? [y/N]"
            $popupChoice = ($ans -match '^(y|yes)$')
        }
        if ($popupChoice) {
            $doUpnp = $true
        } else {
            Write-Host '  UPnP     : Skipped (LAN-only via Windows Firewall).'
            return @{ Firewall = $fwStatus; Upnp = 'Skipped (LAN-only)'; LanIp = $lanIp }
        }
    }

    if (-not $lanIp) {
        Write-Host '  UPnP     : Could not forward because no private LAN IPv4 address was found.' -ForegroundColor Yellow
        return @{ Firewall = $fwStatus; Upnp = 'Failed (no LAN IP)'; LanIp = '' }
    }

    Write-Host "  Requesting router UPnP port forward: TCP $Port -> ${lanIp}:${Port} ..."
    $res = Add-UpnpViaCom -Port $Port -LanIp $lanIp
    if (-not $res.Ok) {
        $res = Add-UpnpViaSsdp -Port $Port -LanIp $lanIp
    }

    if ($res.Ok) {
        $extNote = if ($res.ExternalIp) { " (WAN: $($res.ExternalIp):$Port)" } else { '' }
        Write-Host "  UPnP     : Forwarded TCP $Port -> ${lanIp}:${Port} via $($res.Method)$extNote" -ForegroundColor Green
        Write-Host '             To remove later, delete "Wizz Signer Bridge" in your router UPnP/port-forwarding list.'
        if ($res.ExternalIp -and (Test-CgnatOrPrivateIPv4 -IpText $res.ExternalIp)) {
            Write-Host "  [NOTE] Router WAN IP ($($res.ExternalIp)) looks like CGNAT or double-NAT; outside access may still be blocked by your ISP." -ForegroundColor Yellow
        }
        return @{ Firewall = $fwStatus; Upnp = "Forwarded TCP $Port -> ${lanIp}:${Port}$extNote"; LanIp = $lanIp }
    }

    Write-Host "  [WARN] Auto UPnP port forwarding did not succeed: $($res.Reason)" -ForegroundColor Yellow
    Write-Host "         Manual router rule (only if needed outside Wi-Fi): TCP $Port -> ${lanIp}:${Port}" -ForegroundColor Yellow
    Write-Host '         Phones on the same Wi-Fi should still work via the Windows Firewall rule above.' -ForegroundColor Yellow
    return @{ Firewall = $fwStatus; Upnp = 'Unavailable (see manual rule)'; LanIp = $lanIp }
}

function Sanitize-FileName {
    param([string]$Value, [string]$Fallback)
    if ([string]::IsNullOrWhiteSpace($Value)) { return $Fallback }
    $clean = [IO.Path]::GetFileName($Value.Trim())
    foreach ($ch in [IO.Path]::GetInvalidFileNameChars()) {
        $clean = $clean.Replace([string]$ch, '')
    }
    $clean = $clean.Trim(' ', '.')
    if ([string]::IsNullOrWhiteSpace($clean)) { return $Fallback }
    return $clean
}

function Write-RunnerScript {
    param([string]$ProjectDir, [string]$RawRunnerName, [string]$DisplayTitle)
    $runnerName = Sanitize-FileName -Value $RawRunnerName -Fallback 'run-dev.bat'
    if ($runnerName -notmatch '\.(bat|cmd)$') {
        $runnerName = $runnerName + '.bat'
    }
    $runnerPath = Join-Path $ProjectDir $runnerName
    Assert-NotReparsePoint -PathToCheck $runnerPath
    $safeTitle = ($DisplayTitle -replace '[^A-Za-z0-9 _.-]', '').Trim()
    if ([string]::IsNullOrWhiteSpace($safeTitle)) { $safeTitle = 'Wizz Signer' }

    $lines = @(
        '@echo off',
        'setlocal DisableDelayedExpansion',
        'chcp 65001 >nul 2>&1',
        "title $safeTitle (npm run dev)",
        '',
        'pushd "%~dp0"',
        'if errorlevel 1 (',
        '    echo [ERROR] Could not open the project folder.',
        '    pause',
        '    exit /b 1',
        ')',
        '',
        'if exist "%~dp0nodejs\node.exe" set "PATH=%~dp0nodejs;%PATH%"',
        'node.exe -v >nul 2>&1',
        'if errorlevel 1 goto :add_node_paths',
        'where npm.cmd >nul 2>&1',
        'if not errorlevel 1 goto :check_npm',
        '',
        ':add_node_paths',
        'if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"',
        'if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%PATH%;%ProgramFiles%\nodejs"',
        'if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%PATH%;%ProgramFiles(x86)%\nodejs"',
        '',
        ':check_npm',
        'if exist "%APPDATA%\npm" set "PATH=%PATH%;%APPDATA%\npm"',
        'where npm.cmd >nul 2>&1',
        'if not errorlevel 1 goto :check_pkg',
        'echo [ERROR] Node.js / npm was not found on this machine.',
        'echo Run setup-and-run.bat first, then try again.',
        'pause',
        'popd',
        'exit /b 1',
        '',
        ':check_pkg',
        'if exist "package.json" goto :check_deps',
        'echo [ERROR] package.json was not found in this folder:',
        'cd',
        'echo Run setup-and-run.bat again to download the files.',
        'pause',
        'popd',
        'exit /b 1',
        '',
        ':check_deps',
        'if exist "node_modules" goto :start_dev',
        'echo Installing dependencies and devDependencies...',
        'set "NODE_ENV="',
        'call npm.cmd install --include=dev',
        'if not errorlevel 1 goto :start_dev',
        'echo.',
        'echo [ERROR] npm install failed. Check the output above.',
        'pause',
        'popd',
        'exit /b 1',
        '',
        ':start_dev',
        "echo Starting $safeTitle (npm run dev)...",
        'echo.',
        'call npm.cmd run dev',
        'set "DEV_EXIT=%ERRORLEVEL%"',
        'echo.',
        'echo Stopped (exit code %DEV_EXIT%).',
        'pause',
        'popd',
        'exit /b %DEV_EXIT%'
    )

    $content = ($lines -join "`r`n") + "`r`n"
    [IO.File]::WriteAllText($runnerPath, $content, [Text.Encoding]::ASCII)
    Write-Host "  Runner   : $runnerPath" -ForegroundColor Green
    return $runnerPath
}

function Create-DesktopShortcut {
    param([string]$ProjectDir, [string]$RunnerPath, [string]$RawShortcutName, [hashtable]$NodeInfo)
    $desktopDir = [Environment]::GetFolderPath('Desktop')
    if ([string]::IsNullOrWhiteSpace($desktopDir)) {
        $desktopDir = Join-Path $env:USERPROFILE 'Desktop'
    }
    if (-not (Test-Path -LiteralPath $desktopDir -PathType Container)) {
        throw "Desktop folder not found: $desktopDir"
    }

    $shortcutBase = Sanitize-FileName -Value $RawShortcutName -Fallback 'Wizz Signer'
    $shortcutBase = ($shortcutBase -replace '\.lnk$', '').Trim(' ', '.')
    if ([string]::IsNullOrWhiteSpace($shortcutBase)) { $shortcutBase = 'Wizz Signer' }

    $lnkPath = Join-Path $desktopDir ($shortcutBase + '.lnk')
    $shell = $null
    $shortcut = $null
    try {
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($lnkPath)
        $shortcut.TargetPath = $RunnerPath
        $shortcut.WorkingDirectory = $ProjectDir
        $shortcut.WindowStyle = 1
        $shortcut.Description = 'Runs npm run dev in ' + $ProjectDir
        if ($NodeInfo -and $NodeInfo.NodePath -and (Test-Path -LiteralPath $NodeInfo.NodePath)) {
            $shortcut.IconLocation = $NodeInfo.NodePath + ',0'
        } else {
            $shortcut.IconLocation = (Join-Path (Join-Path $env:SystemRoot 'System32') 'cmd.exe') + ',0'
        }
        $shortcut.Save()
    } finally {
        if ($shortcut) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shortcut) }
        if ($shell) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell) }
    }

    Write-Host "  Shortcut : $lnkPath" -ForegroundColor Green
    return $lnkPath
}

try {
    $owner = if ($env:WIZZ_REPO_OWNER) { $env:WIZZ_REPO_OWNER.Trim() } else { 'HerobrinePE' }
    $repo = if ($env:WIZZ_REPO_NAME) { $env:WIZZ_REPO_NAME.Trim() } else { 'ticket-tool-' }
    $branch = if ($env:WIZZ_REPO_BRANCH) { $env:WIZZ_REPO_BRANCH.Trim() } else { 'main' }
    $subdir = if ($env:WIZZ_REPO_SUBDIR) { $env:WIZZ_REPO_SUBDIR.Trim() } elseif ($env:WIZZ_REPO_SUBDIR_SET -eq '1') { '' } else { 'src' }
    $installDir = if ($env:WIZZ_INSTALL_DIR) { $env:WIZZ_INSTALL_DIR.TrimEnd('\') } else { Join-Path $env:USERPROFILE 'WizzSigner' }
    if ($installDir -match '^[A-Za-z]:$') { $installDir = $installDir + '\' }
    $runnerLabel = if ($env:WIZZ_RUNNER_FILE) { $env:WIZZ_RUNNER_FILE } else { 'run-dev.bat' }
    $shortcutLabel = if ($env:WIZZ_SHORTCUT_NAME) { $env:WIZZ_SHORTCUT_NAME } else { 'Wizz Signer' }

    $bridgePort = 8787
    if ($env:WIZZ_BRIDGE_PORT) {
        $parsedPort = 0
        if (-not [int]::TryParse($env:WIZZ_BRIDGE_PORT.Trim(), [ref]$parsedPort) -or $parsedPort -lt 1 -or $parsedPort -gt 65535) {
            throw "Invalid BRIDGE_PORT setting: $($env:WIZZ_BRIDGE_PORT)"
        }
        $bridgePort = $parsedPort
    }
    $fwProfiles = Resolve-FirewallProfiles -RawProfile $env:WIZZ_FIREWALL_PROFILE
    $upnpMode = if ($null -ne $env:WIZZ_ENABLE_UPNP) { $env:WIZZ_ENABLE_UPNP } else { 'ask' }

    $elevLabel = if (Test-IsAdministrator) { 'Yes (Administrator)' } else { 'No' }
    Write-Host "Install folder: $installDir"
    if ($PSCommandPath) {
        Write-Host "Setup script  : $PSCommandPath"
    }
    Write-Host "Elevated      : $elevLabel"
    Write-Host ''

    Refresh-SessionEnvironment
    $nodeInfo = Ensure-NodeJs -InstallDir $installDir
    Write-Host ''
    Download-RepoFiles -Owner $owner -Repo $repo -Branch $branch -Subdir $subdir -TargetDir $installDir

    $projectDir = $installDir
    if (-not (Test-Path -LiteralPath (Join-Path $projectDir 'package.json') -PathType Leaf)) {
        $found = @(Get-ChildItem -LiteralPath $installDir -Filter 'package.json' -File -Recurse -Depth 2 -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notlike '*\node_modules\*' })
        if ($found.Count -eq 1) {
            $projectDir = $found[0].DirectoryName
            Write-Host "  Located package.json in: $projectDir" -ForegroundColor Yellow
        }
    }

    Write-Host ''
    Install-ProjectDependencies -ProjectDir $projectDir -NodeInfo $nodeInfo

    Write-Host ''
    $netResult = Configure-NetworkPort -Port $bridgePort -Profiles $fwProfiles -UpnpMode $upnpMode

    Write-Host ''
    Write-Host '[5/5] Writing runner and creating Desktop shortcut...' -ForegroundColor Cyan
    $runnerPath = Write-RunnerScript -ProjectDir $projectDir -RawRunnerName $runnerLabel -DisplayTitle $shortcutLabel
    $shortcutPath = Create-DesktopShortcut -ProjectDir $projectDir -RunnerPath $runnerPath -RawShortcutName $shortcutLabel -NodeInfo $nodeInfo

    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host '  Setup complete!' -ForegroundColor Green
    Write-Host "  Node.js  : $($nodeInfo.NodeVersion) (npm $($nodeInfo.NpmVersion))"
    Write-Host "  Folder   : $projectDir"
    if ($PSCommandPath) {
        Write-Host "  Script   : $PSCommandPath"
    }
    Write-Host "  Firewall : $($netResult.Firewall)"
    Write-Host "  UPnP     : $($netResult.Upnp)"
    Write-Host "  Runner   : $runnerPath"
    Write-Host "  Shortcut : $shortcutPath"
    if ($env:WIZZ_DELETE_INSTALLER -eq '1' -and $env:WIZZ_NO_PAUSE -ne '1') {
        Write-Host '  Cleanup  : Installer files will be deleted after closing the popup.'
    }
    Write-Host '============================================================' -ForegroundColor Green

    if ($env:WIZZ_NO_PAUSE -eq '1') {
        exit 43
    }

    $doneTitle = 'Wizz Signer'
    $doneMsg = if ($env:WIZZ_DELETE_INSTALLER -eq '1') {
        "Wizz Signer is finished!`r`n`r`nYou can start it anytime from the `"$shortcutLabel`" shortcut on your Desktop.`r`nClick OK to close this message."
    } else {
        "Wizz Signer is finished!`r`n`r`nYou can start it anytime from the `"$shortcutLabel`" shortcut on your Desktop."
    }
    Write-Host ''
    Write-Host '  Waiting for you to close the "Wizz Signer" completion popup...' -ForegroundColor Cyan
    if (Show-CompletionPopup -Title $doneTitle -Message $doneMsg) {
        exit 0
    }
    exit 43
} catch {
    Write-Host ''
    Write-Host "[ERROR] $($_.Exception.Message)" -ForegroundColor Red
    if ($script:NodeInstallAttempted -and -not $script:UserCancelled -and $env:WIZZ_AUTO_RERAN -ne '1' -and $env:WIZZ_NO_PAUSE -ne '1') {
        exit 42
    }
    exit 1
}
#===WIZZ_PS_END===
