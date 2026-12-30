import { Children, cloneElement, isValidElement, useId, type ReactNode } from 'react'
import type { AppSettings } from '../../../../shared/types'
import { useT } from '../../i18n'
import { EGSelect, EGSwitch } from '../../design-system'
import DesktopShortcutSettings, { DesktopFontSettings } from './DesktopShortcutSettings'
import { formatShortcut, shortcutFor } from '../../../../shared/desktop-shortcuts'
import { normalizeSuggestedPrompts } from '../../../../shared/suggested-prompt-settings'
import { desktopShortcutPlatform } from '../../desktop-keyboard'
import DesktopThemeSettings from './DesktopThemeSettings'
import SessionFollowUpSelect from '../composer/SessionFollowUpSelect'
import { normalizeSessionFollowUpBehavior } from '../../../../shared/session-follow-up'

export function PreferenceRow({ title, description, children, group = false }: {
  title: string; description?: string; children: ReactNode; group?: boolean
}): React.JSX.Element {
  const id = useId()
  const descriptionId = description ? `${id}-description` : undefined
  const note = description && <span className="desktop-preference-description" id={descriptionId}>{description}</span>
  if (group) return <fieldset className="desktop-preference-row desktop-preference-group" aria-labelledby={id} aria-describedby={descriptionId}>
    <legend className="desktop-preference-label"><span id={id}>{title}</span>{note}</legend>
    <div className="desktop-preference-control">{children}</div>
  </fieldset>

  // 原生标签覆盖整行，滑块输出、datalist 等辅助节点不接收字段属性。
  return <label className="desktop-preference-row">
    <span className="desktop-preference-label"><span>{title}</span>{note}</span>
    <span className="desktop-preference-control">
      {Children.map(children, child => {
        if (!descriptionId || !isValidElement<{ 'aria-describedby'?: string }>(child)) return child
        if (typeof child.type === 'string' && !['input', 'select', 'button', 'textarea'].includes(child.type)) return child
        return cloneElement(child, { 'aria-describedby': [child.props['aria-describedby'], descriptionId].filter(Boolean).join(' ') })
      })}
    </span>
  </label>
}

export default function DesktopPreferences({ draft, onChange, appearance = false }: {
  draft: AppSettings; onChange(patch: Partial<AppSettings>): void; appearance?: boolean
}): React.JSX.Element {
  const t = useT()
  const zh = draft.language === 'zh'
  const sendKey = shortcutFor('sendMessage', draft.desktopShortcuts)
  const commonSendKey = sendKey === 'Enter' || sendKey === 'CommandOrControl+Enter'
  const prompts = normalizeSuggestedPrompts(draft.suggestedPrompts)
  if (appearance) return <>
    <h2 className="desktop-preference-heading">{zh ? '主题与布局' : 'Theme and layout'}</h2>
    <div className="desktop-preference-card">
      <PreferenceRow title={t('theme')} description={zh ? '选择浅色、深色或跟随系统。' : 'Choose light, dark, or match your system.'}>
        <EGSelect<AppSettings['theme']> aria-label={t('theme')} value={draft.theme} onChange={theme => onChange({ theme })}
          options={[
            { value: 'system', label: t('themeSystem') },
            { value: 'light', label: t('themeLight') },
            { value: 'dark', label: t('themeDark') }
          ]} />
      </PreferenceRow>
      <PreferenceRow title={t('layoutChatScale')}>
        <EGSelect<number> aria-label={t('layoutChatScale')} value={draft.layout.chatScale}
          onChange={chatScale => onChange({ layout: { ...draft.layout, chatScale } })}
          options={[0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25].map(value => ({ value, label: `${Math.round(value * 100)}%` }))} />
      </PreferenceRow>
      <PreferenceRow title={t('layoutChatDensity')}>
        <EGSelect<AppSettings['layout']['chatDensity']> aria-label={t('layoutChatDensity')} value={draft.layout.chatDensity}
          onChange={chatDensity => onChange({ layout: { ...draft.layout, chatDensity } })}
          options={[
            { value: 'comfortable', label: t('chatDensityComfortable') },
            { value: 'compact', label: t('chatDensityCompact') }
          ]} />
      </PreferenceRow>
      <PreferenceRow title={t('layoutSidebarWidth')}><input aria-label={t('layoutSidebarWidth')} type="range" min={220} max={420} step={4} value={draft.layout.sidebarWidth} onChange={event => onChange({ layout: { ...draft.layout, sidebarWidth: Number(event.target.value) } })} /><span>{draft.layout.sidebarWidth}px</span></PreferenceRow>
      <PreferenceRow title={t('layoutToolPanelWidth')}><input aria-label={t('layoutToolPanelWidth')} type="range" min={320} max={720} step={8} value={draft.layout.workbenchSideWidth} onChange={event => onChange({ layout: { ...draft.layout, workbenchSideWidth: Number(event.target.value) } })} /><span>{draft.layout.workbenchSideWidth}px</span></PreferenceRow>
      <PreferenceRow group title={zh ? '字体' : 'Fonts'} description={zh ? '界面、代码编辑器和终端使用的本机字体。' : 'Local fonts used by the interface, editor, and terminal.'}>
        <DesktopFontSettings value={draft.desktopFonts} language={draft.language} onChange={desktopFonts => onChange({ desktopFonts })} />
      </PreferenceRow>
    </div>
    <DesktopThemeSettings value={draft.desktopPersonalization} language={draft.language} onChange={desktopPersonalization => onChange({ desktopPersonalization })} />
    <h2 className="desktop-preference-heading">{zh ? '快捷键' : 'Shortcuts'}</h2>
    <div className="desktop-preference-card"><DesktopShortcutSettings value={draft.desktopShortcuts} language={draft.language} onChange={desktopShortcuts => onChange({ desktopShortcuts })} /></div>
  </>
  return <>
    <h2 className="desktop-preference-heading">{zh ? '权限' : 'Permissions'}</h2>
    <div className="desktop-preference-card">
      <PreferenceRow title={zh ? '默认任务权限' : 'Default task permissions'} description={zh ? '选择新任务以查看、计划或执行开始。文件、命令和外部操作仍遵守各自的授权。' : 'Start new tasks in view, plan, or execute mode. Files, commands, and external actions follow their authorization rules.'}>
        <EGSelect<AppSettings['defaultTaskStrategy']> aria-label={zh ? '默认任务权限' : 'Default task permissions'}
          value={draft.defaultTaskStrategy} onChange={defaultTaskStrategy => onChange({ defaultTaskStrategy })}
          options={[
            { value: 'view', label: t('taskStrategyView') },
            { value: 'plan', label: t('taskStrategyPlan') },
            { value: 'execute', label: t('taskStrategyExecute') }
          ]} />
      </PreferenceRow>
    </div>
    <h2 className="desktop-preference-heading">{zh ? '常规' : 'General'}</h2>
    <div className="desktop-preference-card">
      <PreferenceRow title={zh ? '发送消息' : 'Send messages'} description={zh ? '同时应用于新任务和当前对话。Shift+Enter 始终换行；其他组合可在快捷键中设置。' : 'Applies to new tasks and conversations. Shift+Enter adds a line; other bindings can be configured in Shortcuts.'}>
        <EGSelect native aria-label={zh ? '发送消息' : 'Send messages'} value={commonSendKey ? sendKey : 'custom'}
          onChange={event => onChange({ desktopShortcuts: { ...draft.desktopShortcuts, sendMessage: event.target.value } })}>
          <option value="Enter">Enter</option>
          <option value="CommandOrControl+Enter">{formatShortcut('CommandOrControl+Enter', desktopShortcutPlatform())}</option>
          {!commonSendKey && <option value="custom" disabled>{sendKey ? formatShortcut(sendKey, desktopShortcutPlatform()) : zh ? '已禁用' : 'Disabled'}</option>}
        </EGSelect>
      </PreferenceRow>
      <PreferenceRow title={t('language')} description={zh ? '应用界面语言' : 'Application display language'}>
        <EGSelect<AppSettings['language']> aria-label={t('language')} data-settings-field="language"
          value={draft.language} onChange={language => onChange({ language })}
          options={[{ value: 'zh', label: '简体中文' }, { value: 'en', label: 'English' }]} />
      </PreferenceRow>
      <PreferenceRow title={zh ? '运行中追问' : 'Follow-up behavior'} description={zh ? '补充保留在原任务。暂停、重启或结果待核对时停止自动继续；目标和交付要求修订仍需确认。' : 'Additions stay in the original task. Pausing, restart, or unknown results stop automatic continuation. Goal and requirement revisions still need review.'}>
        <SessionFollowUpSelect labelledByRow value={normalizeSessionFollowUpBehavior(draft.followUpBehavior)} zh={zh} onChange={followUpBehavior => onChange({ followUpBehavior })} />
      </PreferenceRow>

      <PreferenceRow title={t('notificationsEnabled')} description={t('notificationsHint')}>
        <EGSwitch inputClassName="desktop-preference-toggle" aria-label={t('notificationsEnabled')}
          checked={draft.notificationsEnabled} aria-checked={draft.notificationsEnabled}
          onChange={notificationsEnabled => onChange({ notificationsEnabled })} />
      </PreferenceRow>
      <PreferenceRow title={t('preventDisplaySleep')} description={t('preventDisplaySleepHint')}>
        <EGSwitch inputClassName="desktop-preference-toggle" aria-label={t('preventDisplaySleep')}
          checked={draft.preventDisplaySleep} aria-checked={draft.preventDisplaySleep}
          onChange={preventDisplaySleep => onChange({ preventDisplaySleep })} />
      </PreferenceRow>
      <PreferenceRow title={zh ? '自动积累工作方法' : 'Learn reusable skills'} description={zh ? '完成任务后整理并验证可复用的 Skill，供后续同类工作使用。' : 'After successful tasks, extract and validate reusable skills for related work.'}>
        <EGSwitch inputClassName="desktop-preference-toggle" aria-label={zh ? '自动积累工作方法' : 'Learn reusable skills'}
          checked={draft.autoSkillLearningEnabled} aria-checked={draft.autoSkillLearningEnabled}
          onChange={autoSkillLearningEnabled => onChange({ autoSkillLearningEnabled })} />
      </PreferenceRow>
    </div>
    <h2 className="desktop-preference-heading">{zh ? '建议提示' : 'Suggested prompts'}</h2>
    <div className="desktop-preference-card">
      <PreferenceRow title={zh ? '新任务示例' : 'New task examples'} description={zh ? '在新任务输入框下显示可展开的示例。' : 'Show expandable examples below the new task composer.'}>
        <EGSwitch inputClassName="desktop-preference-toggle" aria-label={zh ? '新任务示例' : 'New task examples'}
          checked={prompts.examples} aria-checked={prompts.examples}
          onChange={examples => onChange({ suggestedPrompts: { ...prompts, examples } })} />
      </PreferenceRow>
      <PreferenceRow title={zh ? '上下文建议' : 'Context suggestions'} description={zh ? '允许从任务菜单查看基于当前项目的工作建议，点击后才加载。' : 'Enable on-demand project suggestions in the task menu.'}>
        <EGSwitch inputClassName="desktop-preference-toggle" aria-label={zh ? '上下文建议' : 'Context suggestions'}
          checked={prompts.contextual} aria-checked={prompts.contextual}
          onChange={contextual => onChange({ suggestedPrompts: { ...prompts, contextual } })} />
      </PreferenceRow>
    </div>
  </>
}
