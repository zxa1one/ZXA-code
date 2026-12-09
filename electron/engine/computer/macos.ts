import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import type {
  ComputerPlatformAdapter,
  ComputerProcessInfo,
  ComputerRedactionRegion,
  ComputerScreenshotResult,
  ComputerSystemPermissions,
  ComputerUiNode,
  ComputerWindowInfo,
  NativePermissionBridge,
  SystemPermissionStatus,
} from './types.js'

function runNative(
  command: string,
  args: string[],
  signal: AbortSignal,
  timeoutMs = 15_000,
): Promise<{ stdout: string; stderr: string }> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = execFile(command, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      signal.removeEventListener('abort', onAbort)
      if (error) {
        reject(new Error(stderr?.trim() || error.message))
        return
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) })
    })
    const onAbort = () => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      reject(signal.reason instanceof Error ? signal.reason : new Error('Operation aborted.'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function applyRedactionRegionsMac(
  filePath: string,
  regions: ComputerRedactionRegion[],
  signal: AbortSignal,
): Promise<number> {
  if (!regions.length) return 0
  const script = `
ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  const path = argv[0];
  const regions = JSON.parse(argv[1]);
  const img = $.NSImage.alloc.initWithContentsOfFile(path);
  if (!img || img.isNil()) throw new Error('Unable to load screenshot for redaction.');
  const size = img.size;
  img.lockFocus();
  $.NSColor.blackColor.setFill();
  for (const r of regions) {
    const yFlipped = Math.max(0, size.height - (r.y + r.height));
    $.NSRectFill($.NSMakeRect(r.x, yFlipped, r.width, r.height));
  }
  img.unlockFocus();
  const tiff = img.TIFFRepresentation;
  const rep = $.NSBitmapImageRep.imageRepWithData(tiff);
  const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
  png.writeToFileAtomically(path, true);
  return String(regions.length);
}
`
  await runNative('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, filePath, JSON.stringify(regions)], signal, 10_000)
  return regions.length
}

function normalizeMacKey(raw: string): { modifier?: string; key?: string; keyCode?: number } {
  const k = raw.trim().toLowerCase()
  if (k === 'cmd' || k === 'command' || k === 'meta' || k === 'super') return { modifier: 'command down' }
  if (k === 'ctrl' || k === 'control') return { modifier: 'control down' }
  if (k === 'alt' || k === 'option' || k === 'opt') return { modifier: 'option down' }
  if (k === 'shift') return { modifier: 'shift down' }
  const specialCodes: Record<string, number> = {
    enter: 36, return: 36, tab: 48, space: 49, backspace: 51, delete: 51,
    escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126,
  }
  if (k in specialCodes) return { keyCode: specialCodes[k] }
  return { key: k.slice(0, 1) }
}

const checkInputTarget = `
    if targetPID is not 0 then
      set activePID to unix id of (first application process whose frontmost is true)
      if activePID is not targetPID then error "The target app lost focus. No keyboard input was sent."
    end if`

export const macosComputerAdapter: ComputerPlatformAdapter = {
  platform: 'darwin',

  async checkSystemPermissions(bridge?: NativePermissionBridge): Promise<ComputerSystemPermissions> {
    const details: string[] = []
    let screenRecording: SystemPermissionStatus = bridge?.getScreenStatus?.() ?? 'not-determined'
    let accessibility: SystemPermissionStatus = bridge?.getAccessibilityStatus?.(false) ?? 'not-determined'
    let automation: SystemPermissionStatus = 'not-determined'

    if (accessibility === 'not-determined') {
      try {
        const res = await runNative(
          '/usr/bin/osascript',
          ['-l', 'JavaScript', '-e', 'ObjC.import("ApplicationServices"); String($.AXIsProcessTrusted());'],
          AbortSignal.timeout(4000),
          4000,
        )
        accessibility = res.stdout.trim() === 'true' ? 'granted' : 'denied'
      } catch {
        details.push('Accessibility status could not be probed outside Electron host.')
      }
    }
    try {
      await runNative('/usr/bin/osascript', ['-e', 'tell application "System Events" to get name of first process whose frontmost is true'], AbortSignal.timeout(4000), 4000)
      automation = 'granted'
    } catch (err) {
      automation = 'denied'
      details.push(`Automation probe: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (screenRecording === 'not-determined') {
      details.push('Screen Recording permission is managed by macOS System Settings -> Privacy & Security -> Screen Recording.')
    }
    return {
      platform: 'darwin',
      screenRecording,
      accessibility,
      automation,
      files: 'granted',
      browser: automation,
      checkedAt: Date.now(),
      details,
    }
  },

  async openSystemPermissionSettings(target, bridge) {
    if (bridge?.openSystemSettings) return bridge.openSystemSettings(target)
    const paneMap: Record<typeof target, string> = {
      screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
      automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
      files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
    }
    await runNative('/usr/bin/open', [paneMap[target]], AbortSignal.timeout(5000), 5000)
    return true
  },

  async screenshot({ outputPath, region, redactionRegions, signal }): Promise<ComputerScreenshotResult> {
    const args = ['-x', '-t', 'png']
    if (region) {
      args.push('-R', `${Math.round(region.x)},${Math.round(region.y)},${Math.round(region.width)},${Math.round(region.height)}`)
    }
    args.push(outputPath)
    await runNative('/usr/sbin/screencapture', args, signal, 15_000)
    const redactedCount = redactionRegions?.length
      ? await applyRedactionRegionsMac(outputPath, redactionRegions, signal)
      : 0
    const bytes = await readFile(outputPath)
    return {
      filePath: outputPath,
      mimeType: 'image/png',
      base64: bytes.toString('base64'),
      redactedCount,
    }
  },

  async click({ x, y, button = 'left', double = false, targetPid, signal }) {
    const script = `
ObjC.import('ApplicationServices');
ObjC.import('AppKit');
function run(argv) {
  const x = Number(argv[0]);
  const y = Number(argv[1]);
  const btn = argv[2];
  const dbl = argv[3] === '1';
  const targetPid = Number(argv[4]);
  if (targetPid) {
    const app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    if (app.isNil() || app.processIdentifier !== targetPid) {
      throw new Error('The target app lost focus. No click was sent.');
    }
    const windows = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(
      $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID
    ));
    const top = windows.find((w) => {
      const b = w.kCGWindowBounds;
      return w.kCGWindowLayer === 0 && b && x >= b.X && y >= b.Y &&
        x < b.X + b.Width && y < b.Y + b.Height;
    });
    if (!top || top.kCGWindowOwnerPID !== targetPid) {
      throw new Error('The click point is no longer over the target app. No click was sent.');
    }
  }
  const pt = $.CGPointMake(x, y);
  const downType = btn === 'right' ? $.kCGEventRightMouseDown : btn === 'middle' ? $.kCGEventOtherMouseDown : $.kCGEventLeftMouseDown;
  const upType = btn === 'right' ? $.kCGEventRightMouseUp : btn === 'middle' ? $.kCGEventOtherMouseUp : $.kCGEventLeftMouseUp;
  const mouseBtn = btn === 'right' ? $.kCGMouseButtonRight : btn === 'middle' ? $.kCGMouseButtonCenter : $.kCGMouseButtonLeft;
  const post = (clickState) => {
    const down = $.CGEventCreateMouseEvent(null, downType, pt, mouseBtn);
    const up = $.CGEventCreateMouseEvent(null, upType, pt, mouseBtn);
    $.CGEventSetIntegerValueField(down, $.kCGMouseEventClickState, clickState);
    $.CGEventSetIntegerValueField(up, $.kCGMouseEventClickState, clickState);
    $.CGEventPost($.kCGHIDEventTap, down);
    $.CGEventPost($.kCGHIDEventTap, up);
  };
  post(1);
  if (dbl) { delay(0.05); post(2); }
  return 'ok';
}
`
    await runNative('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, String(x), String(y), button,
      double ? '1' : '0', String(targetPid ?? 0)], signal, 8000)
    return `${double ? 'Double-clicked' : 'Clicked'} ${button} at (${x}, ${y}).`
  },

  async move({ x, y, signal }) {
    const script = `
ObjC.import('ApplicationServices');
function run(argv) {
  const pt = $.CGPointMake(Number(argv[0]), Number(argv[1]));
  const ev = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, $.kCGMouseButtonLeft);
  $.CGEventPost($.kCGHIDEventTap, ev);
  return 'ok';
}
`
    await runNative('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, String(x), String(y)], signal, 8000)
    return `Moved cursor to (${x}, ${y}).`
  },

  async scroll({ x, y, deltaX = 0, deltaY, signal }) {
    const script = `
ObjC.import('ApplicationServices');
function run(argv) {
  const hasPos = argv[0] !== '';
  if (hasPos) {
    const move = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, $.CGPointMake(Number(argv[0]), Number(argv[1])), $.kCGMouseButtonLeft);
    $.CGEventPost($.kCGHIDEventTap, move);
  }
  const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, Number(argv[3]), Number(argv[2]));
  $.CGEventPost($.kCGHIDEventTap, ev);
  return 'ok';
}
`
    await runNative(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', script, x === undefined ? '' : String(x), y === undefined ? '' : String(y), String(deltaX), String(deltaY)],
      signal,
      8000,
    )
    return `Scrolled (${deltaX}, ${deltaY})${x !== undefined && y !== undefined ? ` at (${x}, ${y})` : ''}.`
  },

  async drag({ fromX, fromY, toX, toY, signal }) {
    const script = `
ObjC.import('ApplicationServices');
function run(argv) {
  const x1 = Number(argv[0]), y1 = Number(argv[1]), x2 = Number(argv[2]), y2 = Number(argv[3]);
  const p1 = $.CGPointMake(x1, y1);
  const p2 = $.CGPointMake(x2, y2);
  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, p1, $.kCGMouseButtonLeft));
  delay(0.05);
  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, p2, $.kCGMouseButtonLeft));
  delay(0.05);
  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, p2, $.kCGMouseButtonLeft));
  return 'ok';
}
`
    await runNative('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, String(fromX), String(fromY), String(toX), String(toY)], signal, 8000)
    return `Dragged from (${fromX}, ${fromY}) to (${toX}, ${toY}).`
  },

  async typeText({ text, targetPid, signal }) {
    const script = `
on run argv
  set txt to item 1 of argv
  set targetPID to (item 2 of argv) as integer
  tell application "System Events"${checkInputTarget}
    keystroke txt
  end tell
end run
`
    await runNative('/usr/bin/osascript', ['-e', script, text, String(targetPid ?? 0)], signal, 10_000)
    return `Typed ${text.length} character(s).`
  },

  async hotkey({ keys, targetPid, signal }) {
    const parsed = keys.map(normalizeMacKey)
    const modifiers = parsed.map((p) => p.modifier).filter((m): m is string => Boolean(m))
    const main = parsed.find((p) => p.key !== undefined || p.keyCode !== undefined)
    if (!main) throw new Error('Hotkey requires at least one non-modifier key.')
    const usingClause = modifiers.length ? ` using {${modifiers.join(', ')}}` : ''
    const action = main.keyCode !== undefined
      ? `key code ${main.keyCode}${usingClause}`
      : `keystroke ${JSON.stringify(main.key)}${usingClause}`
    const script = `
on run argv
  set targetPID to (item 1 of argv) as integer
  tell application "System Events"${checkInputTarget}
    ${action}
  end tell
end run
`
    await runNative('/usr/bin/osascript', ['-e', script, String(targetPid ?? 0)], signal, 8000)
    return `Sent hotkey: ${keys.join('+')}.`
  },

  async getWindows({ app, signal }): Promise<ComputerWindowInfo[]> {
    const script = `
function run(argv) {
  const filter = (argv[0] || '').toLowerCase();
  const se = Application('System Events');
  const procs = se.applicationProcesses.whose({ backgroundOnly: false })();
  const out = [];
  for (const p of procs) {
    let name = '';
    try { name = p.name(); } catch { continue; }
    if (filter && !name.toLowerCase().includes(filter)) continue;
    let focused = false;
    let pid = 0;
    try { focused = Boolean(p.frontmost()); pid = Number(p.unixId()); } catch {}
    let wins = [];
    try { wins = p.windows(); } catch { wins = []; }
    if (!wins.length) {
      out.push({ app: name, title: '', pid, focused });
      continue;
    }
    for (const w of wins) {
      let title = '';
      let bounds;
      try { title = String(w.name() || ''); } catch {}
      try {
        const pos = w.position();
        const sz = w.size();
        bounds = { x: Number(pos[0]), y: Number(pos[1]), width: Number(sz[0]), height: Number(sz[1]) };
      } catch {}
      out.push({ app: name, title, pid, bounds, focused });
    }
  }
  return JSON.stringify(out.slice(0, 80));
}
`
    const { stdout } = await runNative('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, app ?? ''], signal, 10_000)
    return JSON.parse(stdout || '[]') as ComputerWindowInfo[]
  },

  async focusWindow({ app, title, signal }) {
    const script = `
on run argv
  set targetApp to item 1 of argv
  tell application targetApp to activate
end run
`
    await runNative('/usr/bin/osascript', ['-e', script, app], signal, 8000)
    return `Focused application "${app}"${title ? ` (window: ${title})` : ''}.`
  },

  async launchApp({ app, args = [], signal }) {
    const cleanApp = app.trim()
    if (!cleanApp || cleanApp.startsWith('-') || cleanApp.includes('\0')) {
      throw new Error('Invalid application name.')
    }
    const openArgs = ['-a', cleanApp]
    if (args.length) openArgs.push('--args', ...args)
    await runNative('/usr/bin/open', openArgs, signal, 10_000)
    return `Launched application "${cleanApp}".`
  },

  async uiTree({ app, maxDepth = 3, maxNodes = 80, signal }): Promise<ComputerUiNode[]> {
    const script = `
function run(argv) {
  const targetApp = argv[0] || '';
  const maxDepth = Math.min(5, Math.max(1, Number(argv[1]) || 3));
  const maxNodes = Math.min(150, Math.max(10, Number(argv[2]) || 80));
  const se = Application('System Events');
  const proc = targetApp
    ? se.applicationProcesses.byName(targetApp)
    : se.applicationProcesses.whose({ frontmost: true })[0];
  let count = 0;
  function attribute(el, name) {
    try {
      const v = el.attributes.byName(name).value();
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
    } catch {}
    return '';
  }
  function walk(el, depth) {
    if (count >= maxNodes || depth > maxDepth) return null;
    count++;
    const node = { role: 'unknown' };
    try { node.role = String(el.role() || 'unknown'); } catch {}
    const control = /^(AXButton|AXStaticText|AXTextField|AXMenuItem|AXCheckBox|AXRadioButton|AXPopUpButton)$/.test(node.role);
    let title = control ? attribute(el, 'AXDescription') : '';
    try { if (!title) title = el.title() || el.name() || el.description() || ''; } catch {}
    if (title) node.title = String(title).slice(0, 120);
    let value = attribute(el, 'AXValue');
    try {
      if (!value) {
        const v = el.value();
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') value = String(v);
      }
    } catch {}
    if (value) node.value = value.slice(0, 120);
    try {
      const pos = el.position();
      const sz = el.size();
      if (pos && sz) node.bounds = { x: Number(pos[0]), y: Number(pos[1]), width: Number(sz[0]), height: Number(sz[1]) };
    } catch {}
    if (depth < maxDepth && count < maxNodes) {
      let children = [];
      try { children = el.uiElements(); } catch { children = []; }
      const mapped = [];
      for (const child of children) {
        if (count >= maxNodes) break;
        const c = walk(child, depth + 1);
        if (c) mapped.push(c);
      }
      if (mapped.length) node.children = mapped;
    }
    return node;
  }
  const wins = proc.windows();
  const out = [];
  for (const w of wins) {
    if (count >= maxNodes) break;
    const tree = walk(w, 0);
    if (tree) out.push(tree);
  }
  return JSON.stringify(out);
}
`
    const { stdout } = await runNative(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', script, app ?? '', String(maxDepth), String(maxNodes)],
      signal,
      12_000,
    )
    return JSON.parse(stdout || '[]') as ComputerUiNode[]
  },

  async browser({ action, url, browser = 'Google Chrome', signal }) {
    const cleanBrowser = browser.trim()
    if (!cleanBrowser || cleanBrowser.startsWith('-') || cleanBrowser.includes('\0')) {
      throw new Error('Invalid browser name.')
    }
    if (action === 'open_url') {
      if (!url) throw new Error('URL is required for open_url.')
      const parsed = new URL(url)
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Only http:// and https:// URLs are allowed in computer_browser.')
      }
      await runNative('/usr/bin/open', ['-a', cleanBrowser, parsed.toString()], signal, 8000)
      return `Opened ${parsed.toString()} in ${cleanBrowser}.`
    }
    const target = /safari/i.test(browser) ? 'Safari' : 'Google Chrome'
    const script = target === 'Safari'
      ? (action === 'get_active_tab'
          ? 'tell application "Safari" to return (name of current tab of front window) & " | " & (URL of current tab of front window)'
          : 'tell application "Safari" to return URL of every tab of front window')
      : (action === 'get_active_tab'
          ? 'tell application "Google Chrome" to return (title of active tab of front window) & " | " & (URL of active tab of front window)'
          : 'tell application "Google Chrome" to return URL of every tab of front window')
    const { stdout } = await runNative('/usr/bin/osascript', ['-e', script], signal, 8000)
    return stdout.trim() || '(no active browser tabs)'
  },

  async processList({ filter, limit = 50, signal }): Promise<ComputerProcessInfo[]> {
    const { stdout } = await runNative('/bin/ps', ['-axo', 'pid=,ppid=,%cpu=,%mem=,comm='], signal, 8000)
    const lower = filter?.toLowerCase()
    const rows: ComputerProcessInfo[] = []
    for (const line of stdout.split(/\r?\n/)) {
      const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+([\d.]+)\s+(.+)$/.exec(line)
      if (!m) continue
      const name = m[5].trim()
      if (lower && !name.toLowerCase().includes(lower)) continue
      rows.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        cpu: Number(m[3]),
        memory: Number(m[4]),
        name,
      })
      if (rows.length >= limit) break
    }
    return rows
  },
}
