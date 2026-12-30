import type { AppSettings } from '../../../../shared/types'
import { normalizeNotificationPreferences } from '../../../../shared/desktop-behavior-preferences'
import { EGSelect, EGSwitch } from '../../design-system'
import { PreferenceRow } from './DesktopPreferences'
export default function NotificationPreferences({ draft, onChange }: { draft: AppSettings; onChange(patch: Partial<AppSettings>): void }): React.JSX.Element {
  const zh = draft.language === 'zh', config = normalizeNotificationPreferences(draft.notificationPreferences)
  const labels = { failures: zh ? '任务失败' : 'Task failures', approvals: zh ? '等待审批' : 'Approval requests', sound: zh ? '通知声音' : 'Notification sound' }
  return <section><h2 className="desktop-preference-heading">{zh ? '桌面通知' : 'Desktop notifications'}</h2><div className="desktop-preference-card">
    <PreferenceRow title={zh ? '允许桌面通知' : 'Allow desktop notifications'} description={zh ? '也需要系统允许 EastGenesis 发送通知。' : 'Your system must also allow EastGenesis notifications.'}>
      <EGSwitch inputClassName="desktop-preference-toggle" aria-label={zh ? '允许桌面通知' : 'Allow desktop notifications'}
        checked={draft.notificationsEnabled} aria-checked={draft.notificationsEnabled}
        onChange={notificationsEnabled => onChange({ notificationsEnabled })} />
    </PreferenceRow>
    <PreferenceRow title={zh ? '任务完成' : 'Task completion'}>
      <EGSelect<typeof config.completion> aria-label={zh ? '任务完成通知' : 'Task completion notifications'}
        disabled={!draft.notificationsEnabled} value={config.completion}
        onChange={completion => onChange({ notificationPreferences: { ...config, completion } })}
        options={[
          { value: 'never', label: zh ? '从不' : 'Never' },
          { value: 'background', label: zh ? '仅工作台在后台时' : 'When the workbench is in the background' },
          { value: 'always', label: zh ? '总是' : 'Always' }
        ]} />
    </PreferenceRow>
    {(['failures', 'approvals', 'sound'] as const).map(key => (
      <PreferenceRow key={key} title={labels[key]}>
        <EGSwitch inputClassName="desktop-preference-toggle" aria-label={labels[key]} disabled={!draft.notificationsEnabled}
          checked={config[key]} aria-checked={config[key]}
          onChange={checked => onChange({ notificationPreferences: { ...config, [key]: checked } })} />
      </PreferenceRow>
    ))}
  </div></section>
}
