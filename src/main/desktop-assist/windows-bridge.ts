import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import type { DesktopControlAction, DesktopRect } from '../../shared/desktop-assist-types'
import { buildMinimalSubprocessEnv } from '../security/subprocess-environment'
import { WINDOWS_WORKER_SOURCE } from './windows-worker-source'

export interface NativeTarget {
  hwnd: number
  pid: number
  stamp: string
  app: string
  title: string
}
export interface NativeControl extends DesktopRect {
  scope: string
  key: string
  label: string
  role: string
  actions: DesktopControlAction[]
  state?: string
}
export interface NativeView extends DesktopRect {
  version: string
  controls: NativeControl[]
  preview?: string
  truncated: boolean
}
export interface NativeActionResult {
  verified: 'value' | 'toggle' | 'selected' | 'scrolled' | 'changed' | 'unconfirmed'
  after: NativeView
}
export type NativeOperation = 'invoke' | 'toggle' | 'select' | 'set' | 'up' | 'down'
export interface WindowBridge {
  list(): Promise<NativeTarget[]>
  observe(target: NativeTarget, preview: boolean): Promise<NativeView>
  point(target: NativeTarget, version: string, key: string): Promise<DesktopRect & { visible: boolean }>
  act(target: NativeTarget, version: string, key: string, op: NativeOperation, text?: string): Promise<NativeActionResult>
  close(): void
}
export class DesktopBridgeError extends Error {
  constructor(readonly code: string) {
    super(code === 'target' ? '目标窗口已切换、关闭或不可用，请重新选择。'
      : code === 'changed' ? '窗口内容已变化，请刷新后再确认。'
      : code === 'browser-pending' ? '浏览器尚未提供页面内容，请稍后刷新并重新选择窗口。'
      : code === 'unsupported' ? '此控件不支持安全的后台操作。'
      : code === 'cancelled' ? '桌面协作已停止。'
      : code === 'unconfirmed' ? '操作可能已生效，请先核对窗口，不要重复执行。'
      : '暂时无法读取窗口。请确认应用支持 Windows 辅助功能并重新选择。')
  }
}

// No -ExecutionPolicy override, profile, prompt, third-party module, untrusted command
// interpolation or disk script. JSON lines can never be interpreted as shell input.
const program = (confirmCompilation:boolean): string => [
  "$ErrorActionPreference='Stop'",
  '[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)',
  '[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)',
  '$source=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))',
  'Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing,System.Web.Extensions,UIAutomationClient,UIAutomationTypes,WindowsBase,System.Core',
  // This marker acknowledges Add-Type only. It does not inspect a window
  // or imply that Chrome's UIA document is available.
  ...(confirmCompilation ? ["[Console]::WriteLine('uia-compiled')", '[Console]::Out.Flush()'] : []),
  '[EastGenesisAssist]::Run()'
].join(';')

// Keep in sync with the narrow set emitted by EastGenesisAssist.Run().
// Unknown frames cannot prove that an in-flight action did not take effect.
const workerErrors = new Set(['unconfirmed','unsupported','target','changed','browser-pending','unavailable'])
const actionVerification: Record<NativeOperation,NativeActionResult['verified']> = {
  invoke:'changed', toggle:'toggle', select:'selected', set:'value', up:'scrolled', down:'scrolled'
}

/** Single flight. Killing the child revokes pending reads, including a hung UIA provider. */
export class WindowsAssistBridge implements WindowBridge {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly disconnect = new AbortController()
  get disconnected(): AbortSignal { return this.disconnect.signal }
  readonly compilation?: Promise<boolean>
  private compiled?: (success:boolean) => void
  private dead = false
  private buffer = ''
  private pending?: { finish: (result: unknown) => void; fail: (code: string) => void; mutating?: NativeOperation }

  constructor(options?: {confirmCompilation:true}) {
    if (process.platform !== 'win32') throw new DesktopBridgeError('unsupported')
    const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const confirm = options?.confirmCompilation === true
    if (confirm) this.compilation = new Promise(resolve => { this.compiled = resolve })
    this.child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Mta', '-Command', program(confirm)], {
      windowsHide: true, stdio: 'pipe', env: buildMinimalSubprocessEnv()
    })
    const lost = (): void => this.terminate('unavailable')
    this.child.on('error', lost)
    this.child.on('exit', lost)
    this.child.on('close', lost)
    this.child.stdin.on('error', lost).on('close', lost)
    this.child.stderr.on('error', lost).resume()
    this.child.stdout.on('error', lost).on('end', lost).on('close', lost)
    this.child.stdout.setEncoding('utf8').on('data', (data: string) => {
      if (this.dead) return
      this.buffer += data
      if (this.compiled) {
        const lf = 'uia-compiled\n', crlf = 'uia-compiled\r\n'
        if (this.buffer === lf || this.buffer === crlf) {
          this.buffer = ''
          this.compiled(true)
          this.compiled = undefined
        } else if (!lf.startsWith(this.buffer) && !crlf.startsWith(this.buffer)) lost()
        return
      }
      const pending = this.pending
      if (!pending) return lost()
      if (this.buffer.length > 3_000_000) return lost()
      const end = this.buffer.indexOf('\n')
      if (end < 0) return
      if (end !== this.buffer.length - 1) return lost()
      try {
        const reply = JSON.parse(this.buffer)
        this.buffer = ''
        if (reply.ok === true && reply.result != null && !Object.hasOwn(reply,'error')) {
          const result = reply.result
          if (pending.mutating && (result.verified !== actionVerification[pending.mutating] ||
              typeof result.after?.version !== 'string' || !Array.isArray(result.after.controls))) return lost()
          pending.finish(result)
        } else if (reply.ok === false && workerErrors.has(reply.error) && !Object.hasOwn(reply,'result')) {
          pending.fail(reply.error)
        } else lost()
      } catch { lost() }
    })
    try { this.child.stdin.write(Buffer.from(WINDOWS_WORKER_SOURCE, 'utf8').toString('base64') + '\n') }
    catch { lost() }
  }
  list(): Promise<NativeTarget[]> { return this.request({ op: 'list' }) }
  observe(target: NativeTarget, preview: boolean): Promise<NativeView> {
    return this.request({ target, op: preview ? 'observe' : 'read' })
  }
  point(target: NativeTarget, version: string, key: string): Promise<DesktopRect & { visible: boolean }> {
    return this.request({ op: 'point', target, version, key })
  }
  act(target: NativeTarget, version: string, key: string, op: NativeOperation, text?: string): Promise<NativeActionResult> {
    return this.request({ target, version, key, op, text }, op)
  }
  checklistStates(target:NativeTarget,scopes:string[],version?:string):Promise<string[]> {
    return this.request({op:'checklist',target,scopes,version})
  }
  checklistLocations(target:NativeTarget,scopes:string[],version?:string):Promise<{states:string[];positions:unknown[]}> {
    return this.request({op:'checklist',target,scopes,version,locate:true})
  }
  practiceState(target:NativeTarget,scope:string): Promise<string> {
    return this.request({op:'practice',target,key:scope})
  }
  close(): void { this.terminate('cancelled') }
  private terminate(code: string): void {
    if (this.dead) return
    this.dead = true
    this.compiled?.(false)
    this.compiled = undefined
    this.pending?.fail(this.pending.mutating ? 'unconfirmed' : code)
    this.buffer = ''
    if (code === 'unavailable') this.disconnect.abort()
    // A closed input pipe must not skip shutdown. Use only this instance's
    // original child handle, never a PID or a process-name lookup.
    try { this.child.stdin.destroy() } catch { /* detached pipe */ }
    if (this.child.exitCode === null && this.child.signalCode == null && !this.child.killed) {
      try { this.child.kill() } catch { /* already revoked, never replay an uncertain write */ }
    }
  }
  private request<T>(data: Record<string, unknown>, mutating?: NativeOperation): Promise<T> {
    if (this.dead || this.compiled || this.pending) return Promise.reject(new DesktopBridgeError('unavailable'))
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => this.terminate('timeout'), 8500)
      const clear = (): void => { clearTimeout(timeout); this.pending = undefined }
      this.pending = {
        mutating,
        finish: value => { clear(); resolve(value as T) },
        fail: code => { clear(); reject(new DesktopBridgeError(code)) }
      }
      try { this.child.stdin.write(JSON.stringify({ ...data, self: process.pid }) + '\n') }
      catch { this.terminate('unavailable') }
    })
  }
}
