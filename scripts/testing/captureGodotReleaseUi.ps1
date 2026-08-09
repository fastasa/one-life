param(
  [Parameter(Mandatory = $true)]
  [int]$TargetProcessId,
  [string]$OutputDirectory = "D:\One Life\clients\godot\test-output\ui-release",
  [switch]$ExerciseSpace,
  [switch]$ExerciseFocusedSpace,
  [switch]$ExerciseDoubleSpeed,
  [switch]$CapturePlayerMenu,
  [switch]$CaptureApiMenu,
  [switch]$CaptureDeveloperTools,
  [switch]$ExerciseDeveloperOverlays,
  [switch]$CaptureCharacterCard,
  [switch]$ExpandCharacterCard,
  [switch]$CaptureCharacterDetailTabs,
  [int]$CharacterClientX = -1,
  [int]$CharacterClientY = -1,
  [int]$CharacterDetailButtonX = 180,
  [int]$CharacterDetailButtonY = 393
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class OneLifeWindowInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct Rect { public int Left; public int Top; public int Right; public int Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct Point { public int X; public int Y; }

  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr handle, out Rect rect);

  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr handle);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr handle, IntPtr processId);

  [DllImport("user32.dll")]
  public static extern bool AttachThreadInput(uint sourceThread, uint targetThread, bool attach);

  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr handle);

  [DllImport("user32.dll")]
  public static extern IntPtr SetFocus(IntPtr handle);

  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr handle, int command);

  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int x, int y);

  [DllImport("user32.dll")]
  public static extern bool GetCursorPos(out Point point);

  [DllImport("user32.dll")]
  public static extern bool ClientToScreen(IntPtr handle, ref Point point);

  [DllImport("user32.dll")]
  public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extraInfo);

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, UIntPtr extraInfo);

  [DllImport("user32.dll")]
  public static extern bool PrintWindow(IntPtr handle, IntPtr deviceContext, uint flags);

  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr handle, uint message, UIntPtr wParam, IntPtr lParam);

  public static IntPtr MousePosition(int x, int y) {
    return (IntPtr)((y << 16) | (x & 0xffff));
  }
}
"@

$process = Get-Process -Id $TargetProcessId
[OneLifeWindowInput]::SetProcessDPIAware() | Out-Null
for ($attempt = 0; $attempt -lt 30 -and $process.MainWindowHandle -eq [IntPtr]::Zero; $attempt++) {
  Start-Sleep -Milliseconds 200
  $process.Refresh()
}
if ($process.ProcessName -ne "OneLife" -or $process.MainWindowHandle -eq [IntPtr]::Zero) {
  throw "目标 PID 不是可见的 OneLife 窗口：$TargetProcessId"
}

$handle = $process.MainWindowHandle
[OneLifeWindowInput]::ShowWindow($handle, 9) | Out-Null
Start-Sleep -Milliseconds 400
$rect = New-Object OneLifeWindowInput+Rect
if (-not [OneLifeWindowInput]::GetWindowRect($handle, [ref]$rect)) {
  throw "无法读取 OneLife 窗口区域"
}
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($width -lt 640 -or $height -lt 360) {
  throw "OneLife 窗口尺寸异常：${width}x${height}"
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$originalPointer = New-Object OneLifeWindowInput+Point
[OneLifeWindowInput]::GetCursorPos([ref]$originalPointer) | Out-Null

function Save-WindowCapture([string]$Name) {
  $bitmap = New-Object System.Drawing.Bitmap($width, $height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $deviceContext = $graphics.GetHdc()
    try {
      $captured = [OneLifeWindowInput]::PrintWindow($handle, $deviceContext, 2)
    } finally {
      $graphics.ReleaseHdc($deviceContext)
    }
    if (-not $captured) {
      throw "PrintWindow 无法捕获目标 OneLife 窗口"
    }
    $path = Join-Path $OutputDirectory "$Name.png"
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    return $path
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

function Save-ScreenCapture([string]$Name) {
  $bitmap = New-Object System.Drawing.Bitmap($width, $height)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bitmap.Size)
    $path = Join-Path $OutputDirectory "$Name.png"
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    return $path
  } finally {
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

function Move-Pointer([int]$X, [int]$Y) {
  [OneLifeWindowInput]::PostMessage($handle, 0x0200, [UIntPtr]::Zero, [OneLifeWindowInput]::MousePosition($X, $Y)) | Out-Null
	$screenPoint = New-Object OneLifeWindowInput+Point
	$screenPoint.X = $X
	$screenPoint.Y = $Y
	[OneLifeWindowInput]::ClientToScreen($handle, [ref]$screenPoint) | Out-Null
	[OneLifeWindowInput]::SetCursorPos($screenPoint.X, $screenPoint.Y) | Out-Null
  Start-Sleep -Milliseconds 450
}

function Click-Pointer([int]$X, [int]$Y) {
  $position = [OneLifeWindowInput]::MousePosition($X, $Y)
  [OneLifeWindowInput]::PostMessage($handle, 0x0200, [UIntPtr]::Zero, $position) | Out-Null
  [OneLifeWindowInput]::PostMessage($handle, 0x0201, [UIntPtr]::new(1), $position) | Out-Null
  [OneLifeWindowInput]::PostMessage($handle, 0x0202, [UIntPtr]::Zero, $position) | Out-Null
  Start-Sleep -Milliseconds 300
}

function Press-Key([byte]$VirtualKey, [byte]$ScanCode) {
  [OneLifeWindowInput]::keybd_event($VirtualKey, $ScanCode, 0, [UIntPtr]::Zero)
  [OneLifeWindowInput]::keybd_event($VirtualKey, $ScanCode, 0x0002, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 450
}

function Set-WindowForeground([IntPtr]$TargetHandle) {
  $foregroundHandle = [OneLifeWindowInput]::GetForegroundWindow()
  $currentThread = [OneLifeWindowInput]::GetCurrentThreadId()
  $targetThread = [OneLifeWindowInput]::GetWindowThreadProcessId($TargetHandle, [IntPtr]::Zero)
  $foregroundThread = [OneLifeWindowInput]::GetWindowThreadProcessId($foregroundHandle, [IntPtr]::Zero)
  if ($targetThread -ne $currentThread) {
    [OneLifeWindowInput]::AttachThreadInput($currentThread, $targetThread, $true) | Out-Null
  }
  if ($foregroundThread -ne 0 -and $foregroundThread -ne $currentThread) {
    [OneLifeWindowInput]::AttachThreadInput($currentThread, $foregroundThread, $true) | Out-Null
  }
  try {
    [OneLifeWindowInput]::ShowWindow($TargetHandle, 9) | Out-Null
    [OneLifeWindowInput]::BringWindowToTop($TargetHandle) | Out-Null
    [OneLifeWindowInput]::SetForegroundWindow($TargetHandle) | Out-Null
    [OneLifeWindowInput]::SetFocus($TargetHandle) | Out-Null
  } finally {
    if ($foregroundThread -ne 0 -and $foregroundThread -ne $currentThread) {
      [OneLifeWindowInput]::AttachThreadInput($currentThread, $foregroundThread, $false) | Out-Null
    }
    if ($targetThread -ne $currentThread) {
      [OneLifeWindowInput]::AttachThreadInput($currentThread, $targetThread, $false) | Out-Null
    }
  }
  return [OneLifeWindowInput]::GetForegroundWindow() -eq $TargetHandle
}

Move-Pointer 520 300
$defaultCapture = Save-WindowCapture "default"
$playerMenuRootCapture = $null
$playerMenuSavesCapture = $null
$playerMenuCreationCapture = $null
if ($CapturePlayerMenu) {
  $previousForeground = [OneLifeWindowInput]::GetForegroundWindow()
  if (-not (Set-WindowForeground $handle)) {
    throw "无法把 OneLife 窗口切换到前台，玩家菜单测试未执行"
  }
  Press-Key 0x1B 0x01
  $playerMenuRootCapture = Save-WindowCapture "player-menu-root"
  Click-Pointer ([int]($width * 0.5)) ([int]($height * 0.44))
  Start-Sleep -Milliseconds 800
  $playerMenuSavesCapture = Save-WindowCapture "player-menu-saves"
  Press-Key 0x1B 0x01
  Click-Pointer ([int]($width * 0.5)) ([int]($height * 0.535))
  Start-Sleep -Milliseconds 800
  $playerMenuCreationCapture = Save-WindowCapture "player-menu-creation"
  Press-Key 0x1B 0x01
  Press-Key 0x1B 0x01
  if ($previousForeground -ne [IntPtr]::Zero -and $previousForeground -ne $handle) {
    Set-WindowForeground $previousForeground | Out-Null
  }
}
$apiMenuCapture = $null
if ($CaptureApiMenu) {
  $previousForeground = [OneLifeWindowInput]::GetForegroundWindow()
  if (-not (Set-WindowForeground $handle)) {
    throw "无法把 OneLife 窗口切换到前台，API 菜单测试未执行"
  }
  Press-Key 0x1B 0x01
  # 一级菜单默认聚焦人生存档；两次 Tab 后进入 API 配置，再按 Enter。
  Press-Key 0x09 0x0F
  Press-Key 0x09 0x0F
  Press-Key 0x0D 0x1C
  Start-Sleep -Milliseconds 1200
  $apiMenuCapture = Save-WindowCapture "player-menu-api"
  Press-Key 0x1B 0x01
  Press-Key 0x1B 0x01
  if ($previousForeground -ne [IntPtr]::Zero -and $previousForeground -ne $handle) {
    Set-WindowForeground $previousForeground | Out-Null
  }
}
$developerToolsCapture = $null
$developerOverlaysCapture = $null
if ($CaptureDeveloperTools) {
  # GetWindowRect 含标题栏与边框，而 PostMessage 使用客户区坐标；向上预留标题栏高度。
  Click-Pointer ([int]($width - 40)) ([int]($height - 80))
  Start-Sleep -Milliseconds 700
  $developerToolsCapture = Save-WindowCapture "developer-tools"
  if ($ExerciseDeveloperOverlays) {
    $toggleX = [int]($width - 60)
    Click-Pointer $toggleX ([int]($height - 249))
    Click-Pointer $toggleX ([int]($height - 206))
    Click-Pointer $toggleX ([int]($height - 164))
    Click-Pointer $toggleX ([int]($height - 121))
    Start-Sleep -Milliseconds 1400
    $developerOverlaysCapture = Save-WindowCapture "developer-overlays"
  }
  Click-Pointer ([int]($width - 40)) ([int]($height - 80))
}
$characterCardCapture = $null
$characterDetailExpandedCapture = $null
$characterObservableCapture = $null
$characterBodyCapture = $null
$characterSkillsCapture = $null
$characterAttributesCapture = $null
$characterInventoryCapture = $null
if ($CaptureCharacterCard) {
  # 默认值保留旧第一房间坐标；角色或窗口布局改变时必须显式传入客户区坐标，避免假点击。
  Set-WindowForeground $handle | Out-Null
  $characterX = if ($CharacterClientX -ge 0) { $CharacterClientX } else { [int]($width * 0.600) }
  $characterY = if ($CharacterClientY -ge 0) { $CharacterClientY } else { [int]($height - 295) }
  Move-Pointer $characterX $characterY
  [OneLifeWindowInput]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [OneLifeWindowInput]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 600
  $characterCardCapture = Save-WindowCapture "character-card-avatar"
  if ($ExpandCharacterCard) {
    Click-Pointer $CharacterDetailButtonX $CharacterDetailButtonY
    Start-Sleep -Milliseconds 600
    $characterDetailExpandedCapture = Save-WindowCapture "character-card-expanded"
    if ($CaptureCharacterDetailTabs) {
      # 详情页签位于横向展开区顶部；逐页抓图，证明标签不是空壳入口。
      Click-Pointer 425 136
      $characterObservableCapture = Save-WindowCapture "character-detail-observable"
      Click-Pointer 490 136
      $characterBodyCapture = Save-WindowCapture "character-detail-body"
      Click-Pointer 548 136
      $characterSkillsCapture = Save-WindowCapture "character-detail-skills"
      Click-Pointer 597 136
      $characterAttributesCapture = Save-WindowCapture "character-detail-attributes"
      Click-Pointer 660 136
      $characterInventoryCapture = Save-WindowCapture "character-detail-inventory"
    }
  }
}
$tooltipCapture = $null
$tooltipForeground = [OneLifeWindowInput]::GetForegroundWindow()
if (Set-WindowForeground $handle) {
  Move-Pointer 1175 30
  Start-Sleep -Milliseconds 1200
  $tooltipCapture = Save-ScreenCapture "tooltip"
  if ($tooltipForeground -ne [IntPtr]::Zero -and $tooltipForeground -ne $handle) {
    Set-WindowForeground $tooltipForeground | Out-Null
  }
}
Move-Pointer 1250 30
$expandedCapture = Save-WindowCapture "time-expanded"
$doubleSpeedStartCapture = $null
$doubleSpeedAfterCapture = $null
if ($ExerciseDoubleSpeed) {
  # 展开态第五个点是 2×。等待一段现实时间后再次截图，以秒位变化证明发行版时钟在推进。
  Click-Pointer 1214 30
  Move-Pointer 520 300
  $doubleSpeedStartCapture = Save-WindowCapture "time-2x-start"
  Start-Sleep -Milliseconds 1300
  $doubleSpeedAfterCapture = Save-WindowCapture "time-2x-after"
  # 本验收从 0× 开始，结束时恢复到第一个点，避免测试继续推进用户世界。
  Move-Pointer 1250 30
  Click-Pointer 1102 30
}
$collapsedAfterLeaveCapture = $null
Move-Pointer 520 300
$collapsedAfterLeaveCapture = Save-WindowCapture "time-collapsed-after-leave"
$messagesCapture = $null
Click-Pointer 640 660
$messagesCapture = Save-WindowCapture "messages-expanded"
Click-Pointer 640 675
$inputCapture = Save-WindowCapture "input-focused"
if (-not $ExerciseFocusedSpace) {
  Click-Pointer 180 180
}

if ($ExerciseSpace -or $ExerciseFocusedSpace) {
  $previousForeground = [OneLifeWindowInput]::GetForegroundWindow()
	if (-not (Set-WindowForeground $handle)) {
	  throw "无法把 OneLife 窗口切换到前台，空格测试未执行"
	}
  Start-Sleep -Milliseconds 250
  $mapPoint = New-Object OneLifeWindowInput+Point
  $mapPoint.X = if ($ExerciseFocusedSpace) { 640 } else { 180 }
  $mapPoint.Y = if ($ExerciseFocusedSpace) { 675 } else { 180 }
  [OneLifeWindowInput]::ClientToScreen($handle, [ref]$mapPoint) | Out-Null
  [OneLifeWindowInput]::SetCursorPos($mapPoint.X, $mapPoint.Y) | Out-Null
  [OneLifeWindowInput]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [OneLifeWindowInput]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 250
  # Godot 的 toggle_pause 使用 physical_keycode，必须携带空格键的硬件扫描码 0x39。
  [OneLifeWindowInput]::keybd_event(0x20, 0x39, 0, [UIntPtr]::Zero)
  [OneLifeWindowInput]::keybd_event(0x20, 0x39, 0x0002, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 250
  if ($previousForeground -ne [IntPtr]::Zero -and $previousForeground -ne $handle) {
	  Set-WindowForeground $previousForeground | Out-Null
  }
}

[OneLifeWindowInput]::SetCursorPos($originalPointer.X, $originalPointer.Y) | Out-Null

[pscustomobject]@{
  ProcessId = $TargetProcessId
  Window = "${width}x${height}"
  DefaultCapture = $defaultCapture
  TooltipCapture = $tooltipCapture
  ExpandedCapture = $expandedCapture
  DoubleSpeedStartCapture = $doubleSpeedStartCapture
  DoubleSpeedAfterCapture = $doubleSpeedAfterCapture
  CollapsedAfterLeaveCapture = $collapsedAfterLeaveCapture
  MessagesCapture = $messagesCapture
  InputCapture = $inputCapture
  PlayerMenuRootCapture = $playerMenuRootCapture
  PlayerMenuSavesCapture = $playerMenuSavesCapture
  PlayerMenuCreationCapture = $playerMenuCreationCapture
  ApiMenuCapture = $apiMenuCapture
  DeveloperToolsCapture = $developerToolsCapture
  DeveloperOverlaysCapture = $developerOverlaysCapture
  CharacterCardCapture = $characterCardCapture
  CharacterDetailExpandedCapture = $characterDetailExpandedCapture
  CharacterObservableCapture = $characterObservableCapture
  CharacterBodyCapture = $characterBodyCapture
  CharacterSkillsCapture = $characterSkillsCapture
  CharacterAttributesCapture = $characterAttributesCapture
  CharacterInventoryCapture = $characterInventoryCapture
  SpacePressed = [bool]$ExerciseSpace
  FocusedSpacePressed = [bool]$ExerciseFocusedSpace
} | ConvertTo-Json -Compress
