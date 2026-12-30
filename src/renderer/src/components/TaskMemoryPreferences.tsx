import { EGButton, EGSelect } from '../design-system'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MemoryOverrides, MemoryPreferences, TaskMemoryPreferences as Snapshot } from '../../../shared/memory-preferences-types'

export function useTaskMemoryPreferences(sessionId: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [readError, setReadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const generation = useRef(0)
  const alive = useRef(false)
  const mutation = useRef<symbol | null>(null)
  const refresh = useCallback(async (): Promise<void> => {
    const token = ++generation.current
    try {
      const next = await window.agentDesk.readTaskMemoryPreferences(sessionId)
      if (alive.current && token === generation.current) { setSnapshot(next); setReadError('') }
    } catch (failure) {
      if (alive.current && token === generation.current) {
        setSnapshot(null)
        setReadError(String(failure instanceof Error ? failure.message : failure))
      }
    }
  }, [sessionId])
  useEffect(() => {
    alive.current = true
    mutation.current = null
    setSnapshot(null)
    setSaveError('')
    setReadError('')
    setSaving(false)
    void refresh()
    const changed = () => { if (!mutation.current) void refresh() }
    const stopSettings = window.agentDesk.onSettingsChanged(changed)
    const stopSession = window.agentDesk.onSessionEvent((id, event) => {
      if (id === sessionId && event.kind === 'meta') changed()
    })
    return () => { alive.current = false; generation.current++; mutation.current = null; stopSettings(); stopSession() }
  }, [sessionId, refresh])
  const save = async (overrides: MemoryOverrides, changedKey?: keyof MemoryPreferences): Promise<void> => {
    if (!snapshot || snapshot.temporary || mutation.current) return
    const operation = Symbol()
    mutation.current = operation
    const current = () => alive.current && mutation.current === operation
    setSaving(true)
    setSaveError('')
    generation.current++
    try {
      const next = await window.agentDesk.updateTaskMemoryPreferences(sessionId, overrides, snapshot.revision, changedKey)
      if (current()) setSnapshot(next)
    } catch (failure) {
      if (current()) setSaveError(String(failure instanceof Error ? failure.message : failure))
    } finally {
      // Reading the effective settings cannot acknowledge a failed write.
      if (current()) await refresh()
      if (current()) { mutation.current = null; setSaving(false) }
    }
  }
  const update = async (key: keyof MemoryPreferences, selection: string): Promise<void> => {
    if (!snapshot || !['on', 'off', 'inherit'].includes(selection)) return
    const overrides: MemoryOverrides = { ...snapshot.overrides }
    if (selection === 'inherit') delete overrides[key]
    else overrides[key] = selection === 'on'
    await save(overrides, key)
  }
  const error = [saveError, readError].filter(Boolean).join(' ')
  return { snapshot, error, saving, refresh, update, saveCurrent: () => save({ ...snapshot?.overrides }) }
}

export default function TaskMemoryPreferences({ control }: { control: ReturnType<typeof useTaskMemoryPreferences> }): React.JSX.Element {
  return <section className="memory-group" aria-label="当前任务的记忆设置">
    <h4 className="settings-h3">当前任务的记忆设置</h4>
    <p className="field-hint">分别选择跟随全局、开启或关闭。关闭后保留历史记录、已有对话和当前任务专属记忆；后续检索与共享写入按此设置执行。</p>
    {(['useSharedMemory', 'contributeSharedMemory'] as const).map(key => <label className="field-label" key={key}>
      {key === 'useSharedMemory' ? '使用共享记忆' : '贡献共享记忆'}
      <EGSelect native disabled={!control.snapshot || control.saving || control.snapshot.temporary}
        value={control.snapshot?.overrides[key] === undefined ? 'inherit' : control.snapshot.overrides[key] ? 'on' : 'off'}
        onChange={event => { void control.update(key, event.target.value) }}>
        <option value="inherit">跟随全局{control.snapshot ? `（${control.snapshot.defaults[key] ? '开启' : '关闭'}）` : ''}</option>
        <option value="on">当前任务开启</option><option value="off">当前任务关闭</option>
      </EGSelect>
      {control.snapshot && <span className="field-hint">当前生效：{control.snapshot.effective[key] ? '开启' : '关闭'}</span>}
    </label>)}
    {control.snapshot?.temporary && <p className="field-hint">临时资料环境不使用或贡献共享记忆。</p>}
    {control.snapshot?.pending && <div className="notice" role="status">
      上次设置尚未保存完成。请核对当前选项，受影响的共享权限保持关闭。
      <EGButton type="button" size="sm" variant="ghost" disabled={control.saving}
        onClick={() => void control.saveCurrent()}>保存当前选项</EGButton>
    </div>}
    {control.error && <div className="notice notice-error" role="alert">{control.error}</div>}
    {control.error && <EGButton type="button" size="sm" variant="ghost" disabled={control.saving}
      onClick={() => void control.refresh()}>重新读取设置</EGButton>}
  </section>
}
