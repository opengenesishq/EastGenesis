import './task-entry-groups.css'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { EGButton, EGInput } from '../design-system'
import { EGDialogHeader } from '../design-system/components/DialogHeader'
import './desktop-action-surfaces.css'
import { modelOptionsForProvider, useStore } from '../store'
import { useT } from '../i18n'
import { desktopShortcutPlatform } from '../desktop-keyboard'
import {
  buildPaletteCommands,
  buildPluginCommands,
  filterCommandItems
} from '../commands'
import { taskPaletteItems, runPaletteItem, type PaletteItem, type PaletteSection } from './task-palette-items'
import { useHistoryNavigation } from './useHistoryNavigation'
import { projectedPaletteItems } from './experience/projectedComposerCommands'
import { useExperienceProjection } from './experience/ExperienceProjection'
import { useFocusTrap } from '../hooks/use-focus-trap'

export default function CommandPalette(): React.JSX.Element {
  const t = useT()
  const projection = useExperienceProjection()
  const [query, setQuery] = useState('')
  const [taskGroupId, setTaskGroupId] = useState<string>()
  const [activeIndex, setActiveIndex] = useState(0)
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const order = useStore((s) => s.order)
  const activeId = useStore((s) => s.activeId)
  const sessions = useStore((s) => s.sessions)
  const history = useStore((s) => s.history)
  const providers = useStore((s) => s.providers)
  const theme = useStore((s) => s.settings.theme)
  const language = useStore((s) => s.settings.language)
  const desktopShortcuts = useStore((s) => s.settings.desktopShortcuts)
  const pluginRegistry = useStore((s) => s.workbench.pluginRegistry)
  const pluginRegistryLoading = useStore((s) => s.workbench.pluginRegistryLoading)
  const setShowCommandPalette = useStore((s) => s.setShowCommandPalette)
  const setShowNewSession = useStore((s) => s.setShowNewSession)
  const setShowSettings = useStore((s) => s.setShowSettings)
  const selectSession = useStore((s) => s.selectSession)
  const openLatestRewindPanel = useStore((s) => s.openLatestRewindPanel)
  const openBrowserPanel = useStore((s) => s.openBrowserPanel)
  const openDiffPanel = useStore((s) => s.openDiffPanel)
  const openFilesPanel = useStore((s) => s.openFilesPanel)
  const openWorktreePanel = useStore((s) => s.openWorktreePanel)
  const openTerminalPanel = useStore((s) => s.openTerminalPanel)
  const openPluginRegistryPanel = useStore((s) => s.openPluginRegistryPanel)
  const openSubagentPanel = useStore((s) => s.openSubagentPanel)
  const openRoutinePanel = useStore((s) => s.openRoutinePanel)
  const openMemoryPanel = useStore((s) => s.openMemoryPanel)
  const loadPluginRegistryForSlash = useStore((s) => s.loadPluginRegistryForSlash)
  const sendPluginRegistryItemToAgent = useStore((s) => s.sendPluginRegistryItemToAgent)
  const dispatchPluginAgent = useStore((s) => s.dispatchPluginAgent)
  const updateSettings = useStore((s) => s.updateSettings)
  const setModel = useStore((s) => s.setModel)
  const { busy, statusMessage, offlineDialog, resetNavigation, finishNavigation: close, openHistoryEntry } =
    useHistoryNavigation(language, () => setShowCommandPalette(false))
  useFocusTrap(dialog, !offlineDialog, close)
  useLayoutEffect(() => {
    // 仅首次打开时把焦点从标题栏交给搜索框，列表刷新时不抢焦点。
    if (dialog?.contains(document.activeElement)) inputRef.current?.focus({ preventScroll: true })
  }, [dialog])
  // A failed scan clears loading without populating the registry. Retry on the next open.
  const scanRequested = useRef(false)
  useEffect(() => {
    if (pluginRegistry || pluginRegistryLoading || scanRequested.current) return
    scanRequested.current = true
    void loadPluginRegistryForSlash()
  }, [loadPluginRegistryForSlash, pluginRegistry, pluginRegistryLoading])

  const items = useMemo<PaletteItem[]>(() => {
    const activeMeta = activeId ? sessions[activeId]?.meta : undefined
    const commandItems: PaletteItem[] = buildPaletteCommands({
      t,
      desktopShortcuts,
      shortcutPlatform: desktopShortcutPlatform(),
      modelOptions: modelOptionsForProvider(
        providers,
        activeMeta?.providerId ?? '',
        t('autoRoute'),
        activeMeta?.model
      ),
      theme,
      setShowNewSession,
      setShowSettings,
      focusSidebarSearch,
      openLatestRewindPanel,
      openDiffPanel,
      openBrowserPanel,
      openFilesPanel,
      openWorktreePanel,
      openTerminalPanel,
      openPluginRegistryPanel,
      openSubagentPanel,
      openRoutinePanel,
      openMemoryPanel,
      updateSettings,
      setModel
    }).map((item) => ({ ...item, section: 'command' }))
    const taskItems = taskPaletteItems({ order, sessions, history, language, selectSession })

    const pluginItems: PaletteItem[] = projection === 'studio'
      ? buildPluginCommands(pluginRegistry?.items ?? [], {
        sendPluginRegistryItemToAgent,
        dispatchPluginAgent
      }).map((item) => ({ ...item, section: 'plugin' }))
      : []

    return [...projectedPaletteItems(projection, commandItems), ...taskItems, ...pluginItems]
  }, [
    activeId,
    desktopShortcuts,
    dispatchPluginAgent,
    history,
    language,
    openBrowserPanel,
    openDiffPanel,
    openFilesPanel,
    openLatestRewindPanel,
    openMemoryPanel,
    openPluginRegistryPanel,
    openRoutinePanel,
    openSubagentPanel,
    openTerminalPanel,
    openWorktreePanel,
    order,
    pluginRegistry,
    providers,
    projection,
    selectSession,
    sendPluginRegistryItemToAgent,
    sessions,
    setModel,
    setShowNewSession,
    setShowSettings,
    t,
    theme,
    updateSettings
  ])

  // A group can change while an IPC request is in flight. Use its current entries.
  const taskGroup = taskGroupId ? items.find(item => item.id === taskGroupId) : undefined
  const matches = useMemo(() => filterCommandItems(query, taskGroup?.children ?? items).slice(0, 80), [items, query, taskGroup])

  useEffect(() => {
    setActiveIndex(0)
    dialog?.querySelector('.command-palette-list')?.scrollTo(0, 0)
  }, [dialog, query, taskGroupId])

  useEffect(() => {
    if (activeIndex >= matches.length) setActiveIndex(Math.max(0, matches.length - 1))
  }, [activeIndex, matches.length])

  const changeGroup = (group?: PaletteItem): void => {
    resetNavigation()
    setTaskGroupId(group?.id)
    setQuery('')
    setActiveIndex(0)
    inputRef.current?.focus()
  }
  const runItem = (item: PaletteItem | undefined): void => runPaletteItem(item, close, changeGroup, openHistoryEntry)

  const sectionLabel = (section: PaletteSection): string => {
    if (section === 'session') return t('commandSectionSession')
    if (section === 'history') return t('commandSectionHistory')
    if (section === 'plugin') return t('commandSectionPlugin')
    return t('commandSectionCommand')
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.defaultPrevented || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!matches.length) return
      const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-command-id]'))
      const focused = items.indexOf(e.target as HTMLButtonElement)
      const index = focused < 0 ? activeIndex : focused
      const next = (index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length
      setActiveIndex(next)
      if (focused >= 0) items[next]?.focus()
      else items[next]?.scrollIntoView({ block: 'nearest' })
      return
    }
    // 搜索框回车执行高亮项。Tab 进入按钮后让原生回车和空格激活当前按钮。
    if (e.key === 'Enter' && e.target === inputRef.current) {
      e.preventDefault()
      if (!e.repeat) runItem(matches[activeIndex] ?? matches[0])
    }
  }

  // The read-only portal replaces this modal, including its keyboard layer.
  if (offlineDialog) return offlineDialog

  return (
    <div
      className="command-palette-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        close()
      }}
      onKeyDown={onKeyDown}
    >
      <div ref={setDialog} className="command-palette eg-dialog-frame" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <EGDialogHeader titleId={titleId} title={t('commandPaletteTitle')} closeLabel={t('close')} onClose={close} />
        <EGInput
          ref={inputRef}
          className="command-palette-search"
          inputClassName="command-palette-input"
          prefix={<Search size={16} />}
          autoComplete="off"
          aria-label={t('commandPalettePlaceholder')}
          value={query}
          placeholder={t('commandPalettePlaceholder')}
          onChange={(e) => { resetNavigation(); setQuery(e.target.value) }}
        />
        <PaletteTaskScope group={taskGroup} onBack={() => changeGroup()} backLabel={language === 'en' ? 'All tasks and commands' : '返回全部任务与命令'} />
        {busy && <div className="command-palette-task-scope" role="status">
          {language === 'en' ? 'Opening conversation…' : '正在打开会话…'}
        </div>}
        {statusMessage && <div className="command-palette-task-scope notice-error" role="alert">{statusMessage}</div>}
        <div className="command-palette-list" aria-busy={busy}>
          {matches.length === 0 ? (
            <div className="command-palette-empty" role="status">{t('commandNoResults')}</div>
          ) : (
            matches.map((item, index) => (
              <EGButton
                key={item.id}
                variant="ghost"
                title={item.title}
                data-command-id={item.id}
                aria-current={index === activeIndex || undefined}
                className={`command-palette-item ${index === activeIndex ? 'active' : ''}`}
                onFocus={() => setActiveIndex(index)}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => runItem(item)}
              >
                <span className="command-palette-section">{sectionLabel(item.section)}</span>
                <span className="command-palette-main">
                  <span className="command-palette-item-title">{item.title}</span>
                  <span className="command-palette-item-hint">{item.hint}</span>
                </span>
              </EGButton>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

function focusSidebarSearch(): void {
  useStore.getState().setShowSettings(false)
  useStore.getState().setView('list')
  requestAnimationFrame(() => window.dispatchEvent(new Event('eastgenesis:sidebar-search')))
}

function PaletteTaskScope({ group, onBack, backLabel }: { group?: PaletteItem; onBack(): void; backLabel: string }): React.JSX.Element | null {
  if (!group) return null
  return <div className="command-palette-task-scope">
    <EGButton variant="secondary" size="sm" onClick={onBack}>{backLabel}</EGButton>
    <span title={group.title}>{group.title}</span>
  </div>
}
