import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import type {
  ComputerPlatformAdapter,
  ComputerProcessInfo,
  ComputerScreenshotResult,
  ComputerSystemPermissions,
  ComputerUiNode,
  ComputerWindowInfo,
} from './types.js'

function runPowerShell(script: string, signal: AbortSignal, timeoutMs = 15_000): Promise<string> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        signal.removeEventListener('abort', onAbort)
        if (error) {
          reject(new Error(stderr?.trim() || error.message))
          return
        }
        resolve(String(stdout).trim())
      },
    )
    const onAbort = () => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      reject(signal.reason instanceof Error ? signal.reason : new Error('Operation aborted.'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

export const windowsComputerAdapter: ComputerPlatformAdapter = {
  platform: 'win32',

  async checkSystemPermissions(): Promise<ComputerSystemPermissions> {
    return {
      platform: 'win32',
      screenRecording: 'granted',
      accessibility: 'granted',
      automation: 'granted',
      files: 'granted',
      browser: 'granted',
      checkedAt: Date.now(),
      details: ['Windows uses current interactive desktop session and UI Automation under standard user privileges (no UAC elevation).'],
    }
  },

  async openSystemPermissionSettings(target) {
    const uriMap: Record<typeof target, string> = {
      screen: 'ms-settings:privacy-graphics',
      accessibility: 'ms-settings:easeofaccess',
      automation: 'ms-settings:privacy',
      files: 'ms-settings:privacy-broadfilesystemaccess',
    }
    await runPowerShell(`Start-Process ${psQuote(uriMap[target])}`, AbortSignal.timeout(5000), 5000)
    return true
  },

  async screenshot({ outputPath, region, redactionRegions, signal }): Promise<ComputerScreenshotResult> {
    const regJson = JSON.stringify(redactionRegions ?? [])
    const captureScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
${region ? `$x=${Math.round(region.x)}; $y=${Math.round(region.y)}; $w=${Math.round(region.width)}; $h=${Math.round(region.height)}` : '$x=$bounds.Left; $y=$bounds.Top; $w=$bounds.Width; $h=$bounds.Height'}
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
$regions = ConvertFrom-Json ${psQuote(regJson)}
$brush = [System.Drawing.Brushes]::Black
foreach ($r in $regions) { $g.FillRectangle($brush, [int]$r.x, [int]$r.y, [int]$r.width, [int]$r.height) }
$bmp.Save(${psQuote(outputPath)}, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output "$w,$h"
`
    const dims = (await runPowerShell(captureScript, signal, 15_000)).split(',').map(Number)
    const bytes = await readFile(outputPath)
    return {
      filePath: outputPath,
      mimeType: 'image/png',
      width: dims[0] || undefined,
      height: dims[1] || undefined,
      base64: bytes.toString('base64'),
      redactedCount: redactionRegions?.length ?? 0,
    }
  },

  async click({ x, y, button = 'left', double = false, signal }) {
    const downFlag = button === 'right' ? '0x0008' : button === 'middle' ? '0x0020' : '0x0002'
    const upFlag = button === 'right' ? '0x0010' : button === 'middle' ? '0x0040' : '0x0004'
    const script = `
Add-Type -Namespace ZxaWin -Name Input -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
'
[ZxaWin.Input]::SetCursorPos(${Math.round(x)}, ${Math.round(y)}) | Out-Null
[ZxaWin.Input]::mouse_event(${downFlag}, 0, 0, 0, [UIntPtr]::Zero)
[ZxaWin.Input]::mouse_event(${upFlag}, 0, 0, 0, [UIntPtr]::Zero)
${double ? `Start-Sleep -Milliseconds 50; [ZxaWin.Input]::mouse_event(${downFlag}, 0, 0, 0, [UIntPtr]::Zero); [ZxaWin.Input]::mouse_event(${upFlag}, 0, 0, 0, [UIntPtr]::Zero)` : ''}
`
    await runPowerShell(script, signal, 8000)
    return `${double ? 'Double-clicked' : 'Clicked'} ${button} at (${x}, ${y}).`
  },

  async move({ x, y, signal }) {
    const script = `
Add-Type -Namespace ZxaWin -Name Move -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);'
[ZxaWin.Move]::SetCursorPos(${Math.round(x)}, ${Math.round(y)}) | Out-Null
`
    await runPowerShell(script, signal, 8000)
    return `Moved cursor to (${x}, ${y}).`
  },

  async scroll({ x, y, deltaY, signal }) {
    const script = `
Add-Type -Namespace ZxaWin -Name Wheel -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
'
${x !== undefined && y !== undefined ? `[ZxaWin.Wheel]::SetCursorPos(${Math.round(x)}, ${Math.round(y)}) | Out-Null` : ''}
[ZxaWin.Wheel]::mouse_event(0x0800, 0, 0, ${Math.round(deltaY * 120)}, [UIntPtr]::Zero)
`
    await runPowerShell(script, signal, 8000)
    return `Scrolled vertically by ${deltaY}.`
  },

  async drag({ fromX, fromY, toX, toY, signal }) {
    const script = `
Add-Type -Namespace ZxaWin -Name Drag -MemberDefinition '
[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
'
[ZxaWin.Drag]::SetCursorPos(${Math.round(fromX)}, ${Math.round(fromY)}) | Out-Null
[ZxaWin.Drag]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 60
[ZxaWin.Drag]::SetCursorPos(${Math.round(toX)}, ${Math.round(toY)}) | Out-Null
Start-Sleep -Milliseconds 60
[ZxaWin.Drag]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
`
    await runPowerShell(script, signal, 8000)
    return `Dragged from (${fromX}, ${fromY}) to (${toX}, ${toY}).`
  },

  async typeText({ text, signal }) {
    const escaped = text.replace(/[+^%~(){}[\]]/g, '{$&}')
    await runPowerShell(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait(${psQuote(escaped)})`, signal, 8000)
    return `Typed ${text.length} character(s).`
  },

  async hotkey({ keys, signal }) {
    const map: Record<string, string> = {
      ctrl: '^', control: '^', alt: '%', shift: '+',
      enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
      up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', backspace: '{BS}', delete: '{DEL}',
    }
    const seq = keys.map((k) => map[k.toLowerCase()] ?? k.toLowerCase()).join('')
    await runPowerShell(`Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait(${psQuote(seq)})`, signal, 8000)
    return `Sent hotkey: ${keys.join('+')}.`
  },

  async getWindows({ app, signal }): Promise<ComputerWindowInfo[]> {
    const script = `
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
  Select-Object -First 80 @{n='app';e={$_.ProcessName}}, @{n='title';e={$_.MainWindowTitle}}, @{n='pid';e={$_.Id}} |
  ConvertTo-Json -Compress
`
    const raw = await runPowerShell(script, signal, 8000)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ComputerWindowInfo | ComputerWindowInfo[]
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return app ? list.filter((w) => w.app.toLowerCase().includes(app.toLowerCase())) : list
  },

  async focusWindow({ app, signal }) {
    const script = `
Add-Type -Namespace ZxaWin -Name Focus -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);'
$appName = ${psQuote(app)}
$p = Get-Process | Where-Object { $_.ProcessName -like ('*' + $appName + '*') -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $p) { throw ('Window not found for ' + $appName) }
[ZxaWin.Focus]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
`
    await runPowerShell(script, signal, 8000)
    return `Focused window for "${app}".`
  },

  async launchApp({ app, args = [], signal }) {
    const argClause = args.length ? ` -ArgumentList @(${args.map(psQuote).join(',')})` : ''
    await runPowerShell(`Start-Process -FilePath ${psQuote(app)}${argClause}`, signal, 10_000)
    return `Launched application "${app}".`
  },

  async uiTree({ maxDepth = 3, maxNodes = 80, signal }): Promise<ComputerUiNode[]> {
    const safeDepth = Math.min(5, Math.max(1, Math.trunc(Number(maxDepth) || 3)))
    const safeNodes = Math.min(150, Math.max(10, Math.trunc(Number(maxNodes) || 80)))
    const script = `
Add-Type -AssemblyName UIAutomationClient
$root = [System.Windows.Automation.AutomationElement]::FocusedElement
if (-not $root) { $root = [System.Windows.Automation.AutomationElement]::RootElement }
$script:count = 0
function Walk($el, $depth) {
  if ($script:count -ge ${safeNodes} -or $depth -gt ${safeDepth}) { return $null }
  $script:count++
  $rect = $el.Current.BoundingRectangle
  $node = [ordered]@{
    role = $el.Current.ControlType.ProgrammaticName
    title = $el.Current.Name
  }
  if (-not [double]::IsInfinity($rect.X)) {
    $node.bounds = @{ x=[int]$rect.X; y=[int]$rect.Y; width=[int]$rect.Width; height=[int]$rect.Height }
  }
  if ($depth -lt ${safeDepth} -and $script:count -lt ${safeNodes}) {
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $child = $walker.GetFirstChild($el)
    $children = @()
    while ($child -and $script:count -lt ${maxNodes}) {
      $c = Walk $child ($depth + 1)
      if ($c) { $children += $c }
      $child = $walker.GetNextSibling($child)
    }
    if ($children.Count -gt 0) { $node.children = $children }
  }
  return $node
}
@(Walk $root 0) | ConvertTo-Json -Depth 8 -Compress
`
    const raw = await runPowerShell(script, signal, 12_000)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ComputerUiNode | ComputerUiNode[]
    return Array.isArray(parsed) ? parsed : [parsed]
  },

  async browser({ action, url, signal }) {
    if (action === 'open_url') {
      if (!url) throw new Error('URL is required for open_url.')
      const parsed = new URL(url)
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Only http:// and https:// URLs are allowed in computer_browser.')
      }
      await runPowerShell(`Start-Process ${psQuote(parsed.toString())}`, signal, 8000)
      return `Opened ${parsed.toString()} in default browser.`
    }
    return 'Browser tab inspection on Windows requires an active browser window via UI Automation (computer_ui_tree).'
  },

  async processList({ filter, limit = 50, signal }): Promise<ComputerProcessInfo[]> {
    const script = `
Get-Process | Select-Object -First ${Math.min(200, limit)} @{n='pid';e={$_.Id}}, @{n='name';e={$_.ProcessName}}, @{n='cpu';e={[math]::Round($_.CPU,2)}} |
  ConvertTo-Json -Compress
`
    const raw = await runPowerShell(script, signal, 8000)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ComputerProcessInfo | ComputerProcessInfo[]
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return filter ? list.filter((p) => p.name.toLowerCase().includes(filter.toLowerCase())) : list
  },
}
