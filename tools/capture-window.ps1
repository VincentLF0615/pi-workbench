# Capture the Pi Workbench window so we can see what the frontend rendered.
#
# The WebView window is hosted by a "Tauri Window" that is not necessarily the
# process's MainWindowHandle (the tray/overlay windows can own that), so this
# enumerates the process's top-level windows at per-monitor DPI awareness and
# prints the first visible Tauri Window with a real size.
param(
    [string]$ProcessName = "pi-workbench",
    [string]$OutPath = "$env:USERPROFILE\pi-workbench-window.png"
)

Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WorkbenchWindow {
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

# Per-monitor v2: without this the captured bitmap is DPI-virtualised (blurry)
# and window rectangles come back in scaled coordinates.
[void][WorkbenchWindow]::SetProcessDpiAwarenessContext([IntPtr](-4))

$processes = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)
if ($processes.Count -eq 0) {
    Write-Output "$ProcessName is not running"
    exit 1
}
$ids = @($processes | Select-Object -ExpandProperty Id)

$script:handle = [IntPtr]::Zero
[WorkbenchWindow]::EnumWindows({
    param($window, $lParam)
    [uint32]$owner = 0
    [void][WorkbenchWindow]::GetWindowThreadProcessId($window, [ref]$owner)
    if ($ids -notcontains [int]$owner) { return $true }
    if (-not [WorkbenchWindow]::IsWindowVisible($window)) { return $true }
    $class = New-Object System.Text.StringBuilder 256
    [void][WorkbenchWindow]::GetClassName($window, $class, 256)
    $rect = New-Object WorkbenchWindow+RECT
    [void][WorkbenchWindow]::GetWindowRect($window, [ref]$rect)
    if ($class.ToString() -eq "Tauri Window" -and ($rect.Right - $rect.Left) -gt 200) {
        $script:handle = $window
        return $false
    }
    return $true
}, [IntPtr]::Zero) | Out-Null

if ($script:handle -eq [IntPtr]::Zero) {
    Write-Output "no visible Tauri Window found for $ProcessName"
    exit 1
}

$bounds = New-Object WorkbenchWindow+RECT
[void][WorkbenchWindow]::GetWindowRect($script:handle, [ref]$bounds)
$width = $bounds.Right - $bounds.Left
$height = $bounds.Bottom - $bounds.Top
Write-Output "window $width x $height at $($bounds.Left),$($bounds.Top)"

[void][WorkbenchWindow]::SetForegroundWindow($script:handle)
Start-Sleep -Milliseconds 400

$bitmap = New-Object System.Drawing.Bitmap $width, $height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$hdc = $graphics.GetHdc()
# PW_RENDERFULLCONTENT (2) captures the WebView surface, not just the frame.
$ok = [WorkbenchWindow]::PrintWindow($script:handle, $hdc, 2)
$graphics.ReleaseHdc($hdc)
$graphics.Dispose()
if (-not $ok) {
    $bitmap.Dispose()
    Write-Output "PrintWindow failed (handle invalid?)"
    exit 1
}

$dir = Split-Path -Parent $OutPath
if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
}
$bitmap.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()
Write-Output "saved $OutPath"
