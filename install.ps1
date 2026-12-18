param(
  [string]$ProfileDir = '',
  [string]$PackageDir = $PSScriptRoot,
  [switch]$Remove,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$PackageName = '@chameleon/dsh-plugin-motion'
$Scope = '@chameleon'
$Leaf = 'dsh-plugin-motion'

if (-not $ProfileDir) {
  $candidates = @()
  if ($env:DSH_PROFILE_DIR) { $candidates += $env:DSH_PROFILE_DIR }
  if ($env:DSH_HOME) { $candidates += (Join-Path $env:DSH_HOME 'profiles\desktop') }
  if ($env:USERPROFILE) { $candidates += (Join-Path $env:USERPROFILE '.dsh\profiles\desktop') }
  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath (Join-Path $candidate 'package.json')) { $ProfileDir = $candidate; break }
  }
  if (-not $ProfileDir) {
    throw 'Profile directory not found. Pass -ProfileDir <DSH desktop profile directory> (it must contain package.json and node_modules), or set DSH_PROFILE_DIR.'
  }
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  [System.IO.File]::WriteAllText($Path, $Text, [System.Text.UTF8Encoding]::new($false))
}

if (-not (Test-Path -LiteralPath $ProfileDir)) { throw "Profile directory not found: $ProfileDir" }
$pkgFile = Join-Path $ProfileDir 'package.json'
if (-not (Test-Path -LiteralPath $pkgFile)) { throw "Profile package.json not found: $pkgFile" }
$PackageDir = (Resolve-Path -LiteralPath $PackageDir).Path.TrimEnd('\')
$nodeModules = Join-Path $ProfileDir 'node_modules'
if (-not (Test-Path -LiteralPath $nodeModules)) { throw "Profile node_modules not found: $nodeModules" }
$scopeDir = Join-Path $nodeModules $Scope
$linkPath = Join-Path $scopeDir $Leaf

# --- backup ---------------------------------------------------------------
$backupDir = Join-Path $ProfileDir 'backups'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupFile = Join-Path $backupDir ("profile-package.$stamp.json.bak")
if (-not $DryRun) {
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  Copy-Item -LiteralPath $pkgFile -Destination $backupFile -Force
  Write-Host "backup -> $backupFile"
}

# --- read JSON preserving shape ------------------------------------------
$raw = Get-Content -LiteralPath $pkgFile -Raw -Encoding utf8
$json = $raw | ConvertFrom-Json -AsHashtable
if ($null -eq $json) { throw 'profile package.json did not parse into an object' }
if (-not $json.ContainsKey('dependencies') -or $null -eq $json['dependencies']) { $json['dependencies'] = [ordered]@{} }
if (-not $json.ContainsKey('dsh') -or $null -eq $json['dsh']) { $json['dsh'] = [ordered]@{} }
if (-not $json['dsh'].ContainsKey('profile') -or $null -eq $json['dsh']['profile']) { $json['dsh']['profile'] = [ordered]@{} }
$profile = $json['dsh']['profile']
if (-not $profile.ContainsKey('bundles') -or $null -eq $profile['bundles']) { $profile['bundles'] = @() }
$bundles = @($profile['bundles'])

function Get-JunctionTarget([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  $item = Get-Item -LiteralPath $Path -Force
  if ($item.LinkType -in @('Junction', 'SymbolicLink')) { return @($item.Target)[0] }
  return $null
}

if ($Remove) {
  if ($json['dependencies'].ContainsKey($PackageName)) {
    $json['dependencies'].Remove($PackageName)
  }
  $profile['bundles'] = @($bundles | Where-Object { $_ -ne $PackageName })
  $text = ($json | ConvertTo-Json -Depth 30) + "`n"
  if ($DryRun) {
    Write-Host "[dry-run] would remove $PackageName from dependencies and bundles"
  } else {
    Write-Utf8NoBom -Path $pkgFile -Text $text
    Write-Host "removed $PackageName from $pkgFile"
  }
  if (Test-Path -LiteralPath $linkPath) {
    $target = Get-JunctionTarget $linkPath
    if ($null -eq $target) {
      Write-Warning "link path is a real directory, leaving it in place: $linkPath"
    } elseif ($DryRun) {
      Write-Host "[dry-run] would remove junction $linkPath -> $target"
    } else {
      # IO.Directory.Delete on a reparse point removes the link only, never the target.
      [System.IO.Directory]::Delete($linkPath, $false)
      Write-Host "removed junction $linkPath"
    }
  }
} else {
  # Validate the built client before touching the profile.
  $clientFile = Join-Path $PackageDir 'src\client.js'
  if (-not (Test-Path -LiteralPath $clientFile)) { throw "Missing built client bundle: $clientFile (run node build.mjs)" }
  & node --check $clientFile
  if ($LASTEXITCODE -ne 0) { throw 'src/client.js failed node --check' }

  $forwardSlash = $PackageDir -replace '\\', '/'
  $json['dependencies'][$PackageName] = "link:$forwardSlash"
  if ($bundles -notcontains $PackageName) { $bundles += $PackageName }
  $profile['bundles'] = @($bundles)
  $text = ($json | ConvertTo-Json -Depth 30) + "`n"
  if ($DryRun) {
    Write-Host "[dry-run] would link $linkPath -> $PackageDir and add $PackageName"
  } else {
    if (-not (Test-Path -LiteralPath $scopeDir)) { New-Item -ItemType Directory -Force -Path $scopeDir | Out-Null }
    if (Test-Path -LiteralPath $linkPath) {
      $existing = Get-JunctionTarget $linkPath
      if ($existing -and ((Resolve-Path -LiteralPath $existing -ErrorAction SilentlyContinue).Path -eq $PackageDir)) {
        Write-Host "junction already points at $PackageDir"
      } elseif ($existing) {
        [System.IO.Directory]::Delete($linkPath, $false)
        New-Item -ItemType Junction -Path $linkPath -Target $PackageDir | Out-Null
      } else {
        throw "Refusing to overwrite a real directory at $linkPath"
      }
    } else {
      New-Item -ItemType Junction -Path $linkPath -Target $PackageDir | Out-Null
    }
    Write-Utf8NoBom -Path $pkgFile -Text $text
    Write-Host "installed $PackageName -> $PackageDir"
    Write-Host "profile: $pkgFile"
  }
}

# --- status ---------------------------------------------------------------
if (-not $Remove -and (Test-Path -LiteralPath $linkPath)) {
  $target = Get-JunctionTarget $linkPath
  Write-Host "junction target: $target"
}
$running = Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue
if ($running) {
  Write-Host ''
  Write-Host 'DSH desktop is running. This profile has patchReload: live, so the host usually picks up'
  Write-Host 'package.json changes within a few seconds. Reload the window (Ctrl+R) to load the client bundle.'
  Write-Host 'If the row does not appear, restart DSH once; the plugin is loaded from the junction on boot.'
} else {
  Write-Host ''
  Write-Host 'DSH is not running. Start it normally; Paper Motion will load on boot.'
}
