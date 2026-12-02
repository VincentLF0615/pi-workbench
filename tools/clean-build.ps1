# Remove only disposable Cargo intermediates. Keep runnable programs and installers.
[CmdletBinding(SupportsShouldProcess)]
param(
    [string]$TargetDir = $(if ($env:CARGO_TARGET_DIR) {
        $env:CARGO_TARGET_DIR
    } else {
        Join-Path $env:LOCALAPPDATA 'pi-workbench-target-msvc'
    })
)
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($TargetDir)) {
    throw 'A Cargo target directory is required'
}
$target = [IO.Path]::GetFullPath($TargetDir)
if (-not (Test-Path -LiteralPath $target -PathType Container)) {
    Write-Host "Build cleanup: target does not exist: $target"
    return
}
$target = (Get-Item -LiteralPath $target -Force).FullName
if ($target -ne $target.TrimEnd('\')) {
    $target = $target.TrimEnd('\')
}
$targetPrefix = $target.TrimEnd('\') + '\'
$expectedDefault = [IO.Path]::GetFullPath(
    (Join-Path $env:LOCALAPPDATA 'pi-workbench-target-msvc')
).TrimEnd('\')
$marker = Join-Path $target '.rustc_info.json'
$repoRoot = [IO.Path]::GetFullPath((Split-Path $PSScriptRoot -Parent)).TrimEnd('\')

# An arbitrary CARGO_TARGET_DIR must contain a Cargo marker before anything is
# removed. Never accept a filesystem root, profile folder, or source directory.
if (
    $target.TrimEnd('\') -eq [IO.Path]::GetPathRoot($target).TrimEnd('\') -or
    $target.TrimEnd('\') -eq [IO.Path]::GetFullPath($env:USERPROFILE).TrimEnd('\') -or
    $target.TrimEnd('\') -eq $repoRoot -or
    (
        $target.TrimEnd('\') -ne $expectedDefault -and
        -not (Test-Path -LiteralPath $marker -PathType Leaf)
    )
) {
    throw "Refusing to clean an unrecognized Cargo target: $target"
}

$directories = foreach ($profile in @('debug', 'release')) {
    foreach ($name in @('build', 'deps', 'examples', 'incremental', '.fingerprint')) {
        Join-Path $target "$profile\$name"
    }
}
$files = @(
    (Join-Path $target 'debug\.cargo-lock'),
    (Join-Path $target 'release\.cargo-lock')
)

function Test-WithinTarget([string]$Path) {
    $resolved = [IO.Path]::GetFullPath($Path)
    return $resolved.StartsWith($targetPrefix, [StringComparison]::OrdinalIgnoreCase)
}

$before = 0L
foreach ($path in $directories + $files) {
    if (-not (Test-WithinTarget $path)) {
        throw "Refusing to clean a path outside the Cargo target: $path"
    }
    $item = Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    if ($null -eq $item) { continue }
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "Refusing to recursively clean a reparse point: $($item.FullName)"
    }
    if ($item.PSIsContainer) {
        $before += (Get-ChildItem -LiteralPath $item.FullName -File -Recurse -Force -ErrorAction Stop |
            Measure-Object -Property Length -Sum).Sum
    } else {
        $before += $item.Length
    }
}

foreach ($path in $directories) {
    if (-not (Test-Path -LiteralPath $path -PathType Container)) { continue }
    if ($PSCmdlet.ShouldProcess($path, 'Remove disposable Cargo intermediates')) {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
    }
}
foreach ($path in $files) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
    if ($PSCmdlet.ShouldProcess($path, 'Remove disposable Cargo lock file')) {
        Remove-Item -LiteralPath $path -Force -ErrorAction Stop
    }
}

$freed = if ($WhatIfPreference) { $before } else {
    $after = 0L
    foreach ($path in $directories + $files) {
        if (Test-Path -LiteralPath $path) {
            $item = Get-Item -LiteralPath $path -Force
            $after += if ($item.PSIsContainer) {
                (Get-ChildItem -LiteralPath $path -File -Recurse -Force |
                    Measure-Object -Property Length -Sum).Sum
            } else { $item.Length }
        }
    }
    $before - $after
}
$label = if ($WhatIfPreference) { 'Would reclaim' } else { 'Reclaimed' }
Write-Host ("Build cleanup: {0} {1:N2} GiB; kept executables and installers in {2}" -f
    $label, ($freed / 1GB), $target)
