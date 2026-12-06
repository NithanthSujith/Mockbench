# Mockbench setup for Windows PowerShell: writes .env on first run, then shows or changes single
# settings in it.
#
#   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
#   ... -Defaults        no questions: generate the secrets, keep every default
#                        (MOCKBENCH_HOSTNAME becomes <this machine's hostname>.local)
#   ... -Force           overwrite an existing .env instead of leaving it alone
#
#   ... -List [-Json]    every setting: type, value in .env, default, meaning
#   ... -Get KEY         one value from .env, or its default (secrets: never)
#   ... -Set KEY=VALUE [KEY=VALUE...]
#                        validate, then change only those lines of .env;
#                        apply with: docker compose up -d
#
# Settings, their types and descriptions come from .env.example (the catalog), so a setting added
# there is listed, validated and written without a change here. Reference:
# docs/site/environment-variables.md. Exit codes: 0 done, 1 no .env / unknown key for -Get,
# 2 bad usage or value (nothing written). The Git Bash twin is scripts/setup.sh; the two agree.

[CmdletBinding(PositionalBinding = $false)]
param(
  [switch]$Defaults,
  [switch]$Force,
  [switch]$List,
  [switch]$Json,
  [string]$Get,
  [string[]]$Set,
  [switch]$Help,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)

$ErrorActionPreference = 'Stop'

function Write-Err([string]$text) { [Console]::Error.WriteLine($text) }
function Stop-Usage([string]$text) {
  Write-Err "setup: $text (try -Help)"
  exit 2
}

if ($Help) {
  foreach ($line in (Get-Content -LiteralPath $PSCommandPath)) {
    if ($line -notmatch '^#') { break }
    $line -replace '^# ?', ''
  }
  exit 0
}

# Works both as scripts\setup.ps1 in a checkout and as a standalone setup.ps1 downloaded next to
# docker-compose.pull.yml from a release: run wherever .env.example actually is.
Set-Location $PSScriptRoot
if (-not (Test-Path '.env.example')) { Set-Location '..' }
$here = (Get-Location).Path
$examplePath = Join-Path $here '.env.example'
$envPath = Join-Path $here '.env'

$modes = @()
if ($List) { $modes += 'List' }
if ($PSBoundParameters.ContainsKey('Get')) { $modes += 'Get' }
if ($PSBoundParameters.ContainsKey('Set')) { $modes += 'Set' }
if ($Rest) {
  if ($modes -contains 'Set') { $Set = @($Set) + @($Rest) }
  else { Stop-Usage "unknown argument '$($Rest[0])'" }
}
if ($modes.Count -gt 1) { Stop-Usage "-$($modes[0]) and -$($modes[1]) cannot be combined" }
$mode = if ($modes.Count -eq 1) { $modes[0] } else { '' }
if ($mode -and ($Defaults -or $Force)) { Stop-Usage "-$mode cannot be combined with -Defaults or -Force" }
if ($Json -and $mode -ne 'List') { Stop-Usage '-Json goes with -List' }

if (-not (Test-Path $examplePath)) {
  Write-Err 'setup: .env.example is missing - run this from a Mockbench checkout,'
  Write-Err "       or keep it next to setup.ps1 (a release's default.env.example saved as .env.example)."
  exit 1
}

# ---- The catalog: .env.example parsed in file order ----
# Per setting: "# @type <type>", 1-3 "# " description lines, then KEY=default or "# KEY=".
$catalog = New-Object System.Collections.Generic.List[object]
$pendingType = $null
$pendingDesc = @()
foreach ($line in [System.IO.File]::ReadAllLines($examplePath)) {
  if ($line -cmatch '^# @type (.+)$') {
    $pendingType = $Matches[1].Trim()
    $pendingDesc = @()
  } elseif ($null -ne $pendingType -and $line -cmatch '^(# ?)?([A-Z][A-Z0-9_]*)=(.*)$') {
    $commented = [bool]$Matches[1]
    $catalog.Add([pscustomobject]@{
        Key        = $Matches[2]
        Type       = $pendingType
        HasDefault = (-not $commented)
        Default    = $(if ($commented) { '' } else { $Matches[3] })
        Desc1      = $(if ($pendingDesc.Count) { $pendingDesc[0] } else { '' })
        Desc       = ($pendingDesc -join ' ')
      })
    $pendingType = $null
  } elseif ($null -ne $pendingType -and $line.StartsWith('# ')) {
    $pendingDesc += $line.Substring(2).Trim()
  }
}

function Get-Setting([string]$key) {
  foreach ($s in $catalog) { if ($s.Key -ceq $key) { return $s } }
  return $null
}

function Get-ExampleDefault([string]$key) {
  $s = Get-Setting $key
  if ($null -eq $s) { return '' }
  return $s.Default
}

function Get-Description([string]$key) {
  $s = Get-Setting $key
  if ($null -eq $s) { return '' }
  return $s.Desc1
}

# ---- Validation: the same rules apps/api/src/config.ts applies (scripts/setup.test.ts checks) ----
$hostRe = '^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$'
$versionRe = '^v[0-9]+\.[0-9]+(\.[0-9]+(-[0-9A-Za-z.-]+)?)?$'

function Get-Accepts([string]$type) {
  switch -CaseSensitive -Regex ($type) {
    '^port$' { return 'an integer from 1 to 65535' }
    '^int$' { return 'an integer of at least 1' }
    '^int\?$' { return 'an integer of at least 1, or empty for unset' }
    '^bool$' { return 'true or false' }
    '^enum ' { return 'one of: ' + ($type.Substring(5) -replace '\|', ', ') }
    '^hostname$' { return 'a bare hostname such as legion-pc.local (no http://, port or path), or empty for unset' }
    '^version$' { return 'latest or a release tag such as v0.1.0, or empty for latest' }
    '^secret$' { return 'any non-empty value without spaces, quotes, $, backticks or backslashes' }
  }
  return "a value of type '$type'"
}

# Returns @{ Ok; Value (to write); Hint }.
function Test-Value([string]$type, [string]$v) {
  $r = @{ Ok = $false; Value = $v; Hint = '' }
  if ($v -eq '') {
    $r.Ok = @('int?', 'hostname', 'version') -contains $type
    return $r
  }
  if ($type -ceq 'port') {
    $r.Ok = ($v -cmatch '^[0-9]{1,5}$') -and ([int]$v -ge 1) -and ([int]$v -le 65535)
  } elseif ($type -ceq 'int' -or $type -ceq 'int?') {
    $r.Ok = $v -cmatch '^0*[1-9][0-9]*$'
  } elseif ($type -ceq 'bool') {
    $l = $v.ToLowerInvariant()
    if ($l -eq 'true' -or $l -eq '1') { $r.Ok = $true; $r.Value = 'true' }
    elseif ($l -eq 'false' -or $l -eq '0') { $r.Ok = $true; $r.Value = 'false' }
  } elseif ($type.StartsWith('enum ')) {
    $r.Ok = ($type.Substring(5).Split('|')) -ccontains $v
  } elseif ($type -ceq 'hostname') {
    $n = $v.ToLowerInvariant()
    $r.Value = $n
    if ($n -cmatch $hostRe) { $r.Ok = $true; return $r }
    $bare = $n
    $i = $bare.IndexOf('://'); if ($i -ge 0) { $bare = $bare.Substring($i + 3) }
    $i = $bare.IndexOf('/'); if ($i -ge 0) { $bare = $bare.Substring(0, $i) }
    $i = $bare.LastIndexOf(':'); if ($i -ge 0) { $bare = $bare.Substring(0, $i) }
    $bare = $bare.TrimEnd('.')
    if ($bare -ne $n -and $bare -cmatch $hostRe) { $r.Hint = "use the bare name: $bare" }
  } elseif ($type -ceq 'version') {
    $r.Ok = ($v -ceq 'latest') -or ($v -cmatch $versionRe)
    if (-not $r.Ok -and ("v$v" -cmatch $versionRe)) { $r.Hint = "use the tag with its v: v$v" }
  } elseif ($type -ceq 'secret') {
    $r.Ok = $v -notmatch '[\s"''$`\\]'
  }
  return $r
}

# Variables config.ts reads that compose does not pass through from .env (it fixes them or leaves
# them out). Kept in step with scripts/env-catalog-lib.mjs by docs-check.
$notPassedThrough = @('API_PORT', 'CONTROL_RATE_LIMIT', 'DATABASE_URL', 'HOST', 'LOGIN_RATE_LIMIT', 'NODE_ENV', 'TRUST_PROXY')

function Write-UnknownKey([string]$key) {
  if ($notPassedThrough -ccontains $key) {
    Write-Err "setup: $key is not passed through by docker compose, so a line in .env would do nothing."
    Write-Err '       See docs/site/environment-variables.md ("Settings for unusual setups").'
  } else {
    Write-Err "setup: unknown setting '$key' - 'setup.ps1 -List' shows every setting."
  }
}

# ---- Reading .env (values as compose sees them: the last KEY= line wins) ----
$envValues = @{}
$envOrder = New-Object System.Collections.Generic.List[string]
if (Test-Path $envPath) {
  foreach ($line in [System.IO.File]::ReadAllLines($envPath)) {
    if ($line -cmatch '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
      $k = $Matches[1]
      $val = $Matches[2]
      if ($val.Length -ge 2 -and (($val[0] -eq '"' -and $val[-1] -eq '"') -or ($val[0] -eq "'" -and $val[-1] -eq "'"))) {
        $val = $val.Substring(1, $val.Length - 2)
      }
      if (-not $envValues.ContainsKey($k)) { $envOrder.Add($k) }
      $envValues[$k] = $val
    }
  }
}

function Get-RestartHint {
  if ((Test-Path (Join-Path $here 'docker-compose.pull.yml')) -and -not (Test-Path (Join-Path $here 'docker-compose.yml'))) {
    return 'docker compose -f docker-compose.pull.yml up -d'
  }
  return 'docker compose up -d'
}

# ---- -List ----
if ($mode -eq 'List') {
  $items = @()
  foreach ($s in $catalog) {
    $inEnv = $envValues.ContainsKey($s.Key)
    $isSecret = $s.Type -ceq 'secret'
    if ($Json) {
      $items += [pscustomobject][ordered]@{
        key         = $s.Key
        type        = $s.Type
        value       = $(if ($inEnv -and -not $isSecret) { $envValues[$s.Key] } else { $null })
        default     = $(if ($s.HasDefault -and -not $isSecret) { $s.Default } else { $null })
        description = $s.Desc
        inEnv       = $inEnv
      }
      continue
    }
    if (-not $inEnv) { $value = '(not in .env: default applies)' }
    elseif ($isSecret) { $value = $(if ($envValues[$s.Key]) { 'set' } else { 'not set' }) }
    elseif ($envValues[$s.Key] -eq '') { $value = '(empty: unset)' }
    else { $value = $envValues[$s.Key] }
    if (-not $s.HasDefault) { $def = '(unset)' } elseif ($isSecret) { $def = '(generated)' } else { $def = $s.Default }
    $type = $s.Type
    $desc = $s.Desc1
    if ($type.StartsWith('enum ')) { $desc = "[$($type.Substring(5))] $desc"; $type = 'enum' }
    $items += , @($s.Key, $type, $value, $def, $desc)
  }
  $unknown = @($envOrder | Where-Object { $null -eq (Get-Setting $_) })
  if ($Json) {
    foreach ($k in $unknown) {
      $items += [pscustomobject][ordered]@{
        key = $k; type = $null; value = $null; default = $null
        description = 'unknown - ignored by Mockbench (typo?)'; inEnv = $true
      }
    }
    ConvertTo-Json -InputObject @($items) -Depth 3
    exit 0
  }
  if (-not (Test-Path $envPath)) { Write-Err 'No .env here yet: run setup.ps1 with no options to create it. Showing defaults.' }
  $w = @(3, 4, 5, 7)
  foreach ($row in $items) { for ($i = 0; $i -lt 4; $i++) { if ($row[$i].Length -gt $w[$i]) { $w[$i] = $row[$i].Length } } }
  $fmt = "{0,-$($w[0])}  {1,-$($w[1])}  {2,-$($w[2])}  {3,-$($w[3])}  {4}"
  $fmt -f 'KEY', 'TYPE', 'VALUE', 'DEFAULT', 'DESCRIPTION'
  foreach ($row in $items) { $fmt -f $row[0], $row[1], $row[2], $row[3], $row[4] }
  foreach ($k in $unknown) { "{0,-$($w[0])}  unknown - ignored by Mockbench (typo?)" -f $k }
  exit 0
}

# ---- -Get ----
if ($mode -eq 'Get') {
  $s = Get-Setting $Get
  if ($null -eq $s) { Write-UnknownKey $Get; exit 1 }
  if ($s.Type -ceq 'secret') {
    Write-Err "setup: $Get is a secret; secrets are never printed. 'setup.ps1 -List' shows whether it is set."
    exit 2
  }
  if ($envValues.ContainsKey($Get)) { $envValues[$Get] } else { $s.Default }
  exit 0
}

# ---- -Set ----
if ($mode -eq 'Set') {
  if (-not (Test-Path $envPath)) {
    Write-Err "setup: there is no .env in $here yet. Run setup.ps1 with no options first to create it."
    exit 1
  }
  $bad = $false
  $changes = New-Object System.Collections.Generic.List[object]
  foreach ($item in $Set) {
    if ($item -notmatch '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
      Write-Err "setup: '$item' is not KEY=VALUE."
      $bad = $true
      continue
    }
    $key = $Matches[1]
    $value = $Matches[2]
    $s = Get-Setting $key
    if ($null -eq $s) { Write-UnknownKey $key; $bad = $true; continue }
    $r = Test-Value $s.Type $value
    if (-not $r.Ok) {
      $accepts = Get-Accepts $s.Type
      if ($value -eq '') { Write-Err "setup: $key cannot be empty: it accepts $accepts." }
      elseif ($s.Type -ceq 'secret') { Write-Err "setup: the value given for $key is not accepted: it takes $accepts." }
      else { Write-Err "setup: $key=$value is not accepted: it takes $accepts." }
      if ($r.Hint) { Write-Err "       Hint: $($r.Hint)" }
      $bad = $true
      continue
    }
    $changes.Add([pscustomobject]@{ Key = $key; Value = $r.Value; Type = $s.Type })
  }
  if ($bad) {
    Write-Err 'setup: nothing was written.'
    exit 2
  }

  # Split on LF only, so a trailing CR stays part of its line and every other byte is kept.
  $text = [System.IO.File]::ReadAllText($envPath)
  $endsWithNewline = $text.EndsWith("`n")
  $lines = New-Object System.Collections.Generic.List[string]
  if ($text.Length -gt 0) {
    $parts = $text.Split("`n")
    $count = $parts.Length
    if ($endsWithNewline) { $count-- }
    for ($i = 0; $i -lt $count; $i++) { $lines.Add($parts[$i]) }
  }
  $eol = if ($lines.Count -gt 0 -and $lines[0].EndsWith("`r")) { "`r" } else { '' }
  foreach ($c in $changes) {
    $target = -1
    $commented = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i].StartsWith("$($c.Key)=", [StringComparison]::Ordinal)) { $target = $i }
      elseif ($commented -lt 0 -and ($lines[$i].StartsWith("# $($c.Key)=", [StringComparison]::Ordinal) -or
          $lines[$i].StartsWith("#$($c.Key)=", [StringComparison]::Ordinal))) { $commented = $i }
    }
    if ($target -lt 0) { $target = $commented }
    if ($target -ge 0) {
      $ending = if ($lines[$target].EndsWith("`r")) { "`r" } else { '' }
      $lines[$target] = "$($c.Key)=$($c.Value)$ending"
    } else {
      # An old last line without a newline gains one (in the file's style) before the new line.
      if (-not $endsWithNewline -and $lines.Count -gt 0) { $lines[$lines.Count - 1] += $eol }
      $lines.Add("$($c.Key)=$($c.Value)$eol")
      $endsWithNewline = $true
    }
  }
  $out = ($lines -join "`n")
  if ($endsWithNewline -and $lines.Count -gt 0) { $out += "`n" }
  # UTF-8 with no BOM: a BOM would become part of the first variable's name.
  [System.IO.File]::WriteAllText($envPath, $out, (New-Object System.Text.UTF8Encoding $false))

  foreach ($c in $changes) {
    if ($c.Type -ceq 'secret') { Write-Output "Set $($c.Key) (value not printed)." }
    else { Write-Output "Set $($c.Key)=$($c.Value)" }
    if ($c.Key -ceq 'SESSION_SECRET') {
      Write-Err 'setup: warning - a new SESSION_SECRET signs everyone out of every device.'
    } elseif ($c.Key -ceq 'POSTGRES_PASSWORD') {
      Write-Err 'setup: warning - POSTGRES_PASSWORD applies only to a new database volume; the existing'
      Write-Err '       database keeps its old password, so the api will fail to connect.'
    }
  }
  Write-Output "Apply it by restarting Mockbench: $(Get-RestartHint)"
  exit 0
}

# ---- First run: write .env from .env.example ----
if ((Test-Path $envPath) -and (-not $Force)) {
  Write-Output 'setup: .env already exists, leaving it untouched.'
  Write-Output '       Change one setting with -Set KEY=VALUE (-List shows them all),'
  Write-Output '       or re-run with -Force to replace the whole file.'
  exit 0
}

if (Test-Path $envPath) {
  # Postgres reads POSTGRES_PASSWORD only when it initialises its volume, so a new password in .env
  # does not reach a database that already exists: the api would then fail to authenticate.
  Write-Output 'setup: -Force replaces .env, including the database password.'
  Write-Output '       An existing database keeps its old password, so if you have already started'
  Write-Output '       Mockbench, either keep POSTGRES_PASSWORD as it is or remove the volume with'
  Write-Output "       'docker compose down -v' (which deletes your projects)."
  Write-Output ''
}

# A secret goes into .env, which Docker Compose parses: '$' would start an interpolation and '#' a
# comment, so keep typed values to characters that survive that file format intact.
$safe = '^[A-Za-z0-9_.:@+-]+$'

function New-Secret {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Get-StableName {
  # This machine's name as <name>.local, lowercased; empty if it has none.
  $name = ("$env:COMPUTERNAME".Split('.')[0]).ToLowerInvariant()
  if ($name -match '^[a-z0-9]([a-z0-9-]*[a-z0-9])?$') { return "$name.local" }
  return ''
}

function Test-PortBusy([int]$port) {
  try {
    $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop
    return ($null -ne $c)
  } catch { return $false }
}

function Read-Secret([string]$key) {
  $prompt = "${key}: $(Get-Description $key)"
  while ($true) {
    Write-Host $prompt
    $secure = Read-Host '  [Enter] generates a strong random value' -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }

    if ([string]::IsNullOrEmpty($value)) { return (New-Secret) }
    if ($value.Length -lt 16) {
      Write-Host "  Too short ($($value.Length) characters, need at least 16). Try again."
      continue
    }
    if ($value -notmatch $safe) {
      Write-Host '  Use only letters, digits and _ . : @ + - (a $ or # breaks the .env file).'
      continue
    }
    return $value
  }
}

$portDefault = Get-ExampleDefault 'PORT'
if ([string]::IsNullOrEmpty($portDefault)) { $portDefault = '8080' }
$portValue = $portDefault
$hostnameDefault = Get-StableName
$hostnameValue = $hostnameDefault

if ($Defaults -or ([System.Console]::IsInputRedirected)) {
  $sessionValue = New-Secret
  $pgValue = New-Secret
  if (Test-PortBusy ([int]$portValue)) {
    Write-Output "setup: warning - port $portValue is already in use on this machine."
    Write-Output '       Change it before starting: scripts\setup.ps1 -Set PORT=<free port>'
  }
} else {
  Write-Host ''
  Write-Host 'Mockbench setup - four questions, then you are done.'
  Write-Host ''

  # 1. port
  while ($true) {
    Write-Host "PORT: $(Get-Description 'PORT')"
    $reply = Read-Host "  [Enter] keeps $portDefault"
    if ([string]::IsNullOrWhiteSpace($reply)) { $reply = $portDefault }
    $reply = $reply.Trim()
    if (-not (Test-Value 'port' $reply).Ok) {
      Write-Host "  Not a port number ($(Get-Accepts 'port')). Try again."
      continue
    }
    $n = [int]$reply
    if (Test-PortBusy $n) {
      $yes = Read-Host "  Port $n looks busy. Use it anyway? [y/N]"
      if ($yes -notmatch '^[Yy]') { continue }
    }
    $portValue = "$n"
    break
  }
  Write-Host ''

  # 2. session secret
  $sessionValue = Read-Secret 'SESSION_SECRET'

  # 3. database password
  $pgValue = Read-Secret 'POSTGRES_PASSWORD'
  Write-Host ''

  # 4. stable name (ADR 0023 section 11): agent configs that use it survive the LAN IP changing
  while ($true) {
    Write-Host "MOCKBENCH_HOSTNAME: $(Get-Description 'MOCKBENCH_HOSTNAME')"
    if ($hostnameDefault) {
      $reply = Read-Host "  No http:// or port; `"none`" skips it. [Enter] keeps $hostnameDefault"
    } else {
      $reply = Read-Host '  No http:// or port. [Enter] skips it'
    }
    if ([string]::IsNullOrWhiteSpace($reply)) { $reply = $hostnameDefault }
    $reply = $reply.Trim().ToLowerInvariant()
    if ($reply -eq 'none') { $reply = '' }
    $r = Test-Value 'hostname' $reply
    if (-not $r.Ok) {
      $hint = if ($r.Hint) { " $($r.Hint)?" } else { '' }
      Write-Host "  Not accepted: $(Get-Accepts 'hostname').$hint Try again."
      continue
    }
    $hostnameValue = $r.Value
    break
  }
}

$out = foreach ($line in [System.IO.File]::ReadAllLines($examplePath)) {
  if ($line -match '^PORT=') { "PORT=$portValue" }
  elseif ($line -match '^SESSION_SECRET=') { "SESSION_SECRET=$sessionValue" }
  elseif ($line -match '^POSTGRES_PASSWORD=') { "POSTGRES_PASSWORD=$pgValue" }
  elseif ($hostnameValue -and ($line -match '^(# )?MOCKBENCH_HOSTNAME=')) { "MOCKBENCH_HOSTNAME=$hostnameValue" }
  else { $line }
}

# UTF-8 with no BOM: a BOM would become part of the first variable's name and Compose would not see it.
[System.IO.File]::WriteAllLines($envPath, [string[]]$out, (New-Object System.Text.UTF8Encoding $false))

Write-Host ''
Write-Host "Wrote .env (port $portValue, generated or entered secrets, not printed here)."
Write-Host ''
Write-Host 'Start Mockbench:'
Write-Host '  docker compose up'
Write-Host ''
Write-Host "Then open http://localhost:$portValue and register - the first account owns the workspace."
if ($hostnameValue) {
  Write-Host "Teammates can reach it at http://${hostnameValue}:$portValue (MOCKBENCH_HOSTNAME in .env)."
}
Write-Host 'Later, change one setting with: scripts\setup.ps1 -Set KEY=VALUE (-List shows them all).'
