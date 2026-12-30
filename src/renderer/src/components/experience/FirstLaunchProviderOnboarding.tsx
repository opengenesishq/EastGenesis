import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, KeyRound, WandSparkles } from 'lucide-react'
import { EGButton } from '../../design-system'
import { useStore } from '../../store'
import type { WelcomeRoutingMode } from '../../store/welcome-draft'
import { useT } from '../../i18n'
import { desktopShortcutPlatform } from '../../desktop-keyboard'
import { formatShortcut, shortcutFor } from '../../../../shared/desktop-shortcuts'
import { APP_ICON_URL, APP_NAME } from '../../brand'
import ProviderEditor, { type ProviderEditorCloseResult } from '../ProviderEditor'
import type { ProviderExitGuard } from '../use-provider-exit'
import { AUTO_MODEL, type ProviderView } from '../../../../shared/types'
import { isTopFocusLayer, useFocusTrap } from '../../hooks/use-focus-trap'

export const FIRST_LAUNCH_PROVIDER_ONBOARDING_STORAGE_KEY = 'caogen.first-launch-provider-onboarding.v1'

type OnboardingState = 'opened' | 'dismissed' | 'completed'

function readState(): OnboardingState | null {
  if (typeof window === 'undefined') return null
  try {
    const value = window.localStorage.getItem(FIRST_LAUNCH_PROVIDER_ONBOARDING_STORAGE_KEY)
    return value === 'opened' || value === 'dismissed' || value === 'completed' ? value : null
  } catch { return null }
}

function writeState(value: OnboardingState): void {
  try { window.localStorage.setItem(FIRST_LAUNCH_PROVIDER_ONBOARDING_STORAGE_KEY, value) } catch { /* storage is optional */ }
}

export default function FirstLaunchProviderOnboarding(): React.JSX.Element | null {
  const t = useT()
  const sendBinding = useStore((state) => shortcutFor('sendMessage', state.settings.desktopShortcuts))
  const providersLoaded = useStore((state) => state.providersLoaded)
  const providers = useStore((state) => state.providers)
  const sessionCount = useStore((state) => state.order.length)
  const [dismissed, setDismissed] = useState(() => {
    const state = readState()
    return state === 'dismissed' || state === 'completed'
  })
  const [configuring, setConfiguring] = useState(false)
  const [incomplete, setIncomplete] = useState<{ provider: ProviderView; revision: number } | null>(null)
  const exitGuard = useRef<ProviderExitGuard>(null)
  const ready = providers.some(provider => provider.models.length > 0 && (provider.ready || provider.credentialSelectable ||
    (provider.credentialBlockedCode && provider.credentialBlockedCode !== 'missing')))
  const visible = providersLoaded && (!ready || configuring) && sessionCount === 0 && !dismissed
  const [dialogEl, setDialogEl] = useState<HTMLDivElement | null>(null)
  const exampleOrigin = useRef<number | null>(null)
  const initialScope = useRef<WelcomeRoutingMode>('global')

  useEffect(() => {
    if (ready && !configuring && readState() !== 'completed') writeState('completed')
  }, [ready, configuring])

  const connect = (): void => {
    // Saving the first provider also updates app defaults. Keep the routing
    // scope the composer showed before setup, including an explicit lock.
    initialScope.current = useStore.getState().welcomeDraft.routingMode
    setIncomplete(null)
    writeState('opened')
    setConfiguring(true)
  }
  const skip = (): void => {
    writeState('dismissed')
    setDismissed(true)
  }

  useFocusTrap(dialogEl, visible, () => {
    if (configuring) {
      // 配置层：Esc 退回引导（等同于 ProviderEditor 返回）
      if (exitGuard.current && !exitGuard.current()) return
      writeState('opened')
      setConfiguring(false)
    } else {
      // 引导卡：Esc 进入工作台
      skip()
    }
  })

  // 两屏共用同一个 dialog。内容替换会移除原按钮，返回时恢复实际选择的示例。
  useLayoutEffect(() => {
    if (!dialogEl || !isTopFocusLayer(dialogEl)) return
    if (configuring) {
      const field = incomplete && !incomplete.provider.models.length
        ? dialogEl.querySelector<HTMLElement>('[data-provider-field="models"]') : null
      ;(field ?? dialogEl.querySelector<HTMLButtonElement>('button:enabled'))?.focus()
      return
    }
    const index = exampleOrigin.current
    exampleOrigin.current = null
    const example = index == null ? null : dialogEl.querySelectorAll<HTMLButtonElement>('.first-launch-onboarding-example-chip')[index]
    if (!dialogEl.contains(document.activeElement)) {
      (example ?? dialogEl.querySelector<HTMLButtonElement>('.first-launch-onboarding-cta'))?.focus()
    }
  }, [configuring, dialogEl, incomplete])

  const zh = useStore((s) => s.settings.language === 'zh')
  const examplePrompts: string[] = zh
    ? ['读懂这段代码的结构与核心模块', '写一个脚本，批量整理工作区文件', '总结这篇文档的要点、风险与下一步']
    : ['Explain this code structure and core modules', 'Write a script to organize files in this folder', 'Summarize this doc into key points, risks, and next steps']
  // 点示例：先把示例文本写进 welcomeDraft（工作台输入框 value 绑定 draft.text），
  // 再打开配置弹窗；配置完成后文本保留，回到工作台即显示。
  const tryExample = (prompt: string, index: number): void => {
    exampleOrigin.current = index
    useStore.getState().updateWelcomeDraft({ text: prompt })
    connect()
  }

  // Existing installations should keep their current entry point. This gate
  // only appears on a genuinely empty first run, before a task is created.
  if (!visible) return null

  const closeSetup = (result: ProviderEditorCloseResult): void => {
    if (result.reason === 'cancelled') {
      setConfiguring(false)
      return
    }
    if (!(result.provider.credentialSelectable ?? result.provider.ready) || !result.provider.models.length) {
      // Advanced settings can save a partial configuration. Reopen that same
      // provider for editing, even if it is still incomplete after a retry.
      setIncomplete(previous => ({ provider: result.provider, revision: (previous?.revision ?? 0) + 1 }))
      return
    }
    const state = useStore.getState()
    state.updateWelcomeDraft({
      computeSelectionSource: 'user',
      providerId: result.provider.id,
      routingMode: initialScope.current,
      model: initialScope.current === 'fixed' ? result.provider.models[0] : AUTO_MODEL
    })
    writeState('completed')
    setConfiguring(false)
    setDismissed(true)
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.welcome-composer-input')?.focus())
  }

  if (configuring) {
    return (
      <div className="first-launch-onboarding" ref={setDialogEl} role="dialog" aria-modal="true" aria-label={zh ? '配置 EastGenesis 模型' : 'Set up an EastGenesis model'}>
        <section className="first-launch-onboarding-card first-launch-onboarding-setup">
          {incomplete && <div className="notice notice-info" role="status">
            {t('providerSetupSavedTitle', { name: incomplete.provider.name })} · {incomplete.provider.models.length
              ? (zh ? '连接尚不可用，请检查凭据和连接状态。' : 'Connection unavailable. Check credentials and connection status.')
              : (zh ? '请添加至少一个模型后再保存。' : 'Add at least one model and save again.')}
          </div>}
          <ProviderEditor key={incomplete?.revision ?? 0} provider={incomplete?.provider ?? null} onClose={closeSetup} exitGuard={exitGuard} />
        </section>
      </div>
    )
  }

  return (
    <div className="first-launch-onboarding" ref={setDialogEl} role="dialog" aria-modal="true" aria-labelledby="first-launch-onboarding-title">
      <div className="first-launch-onboarding-center">
        <div className="first-launch-onboarding-brand">
          <img className="first-launch-onboarding-brand-mark" src={APP_ICON_URL} alt="" aria-hidden="true" />
          <span>{APP_NAME}</span>
        </div>
        <h2 id="first-launch-onboarding-title" className="first-launch-onboarding-title">{t('onboardingTitle')}</h2>
        <p className="first-launch-onboarding-lede">{t('onboardingLede')}</p>

        <ol className="first-launch-onboarding-features">
          <li>
            <span><KeyRound size={18} aria-hidden="true" /></span>
            <div><strong>{t('onboardingStepConnect')}</strong><small>{t('onboardingStepConnectDesc')}</small></div>
          </li>
          <li>
            <span><WandSparkles size={18} aria-hidden="true" /></span>
            <div><strong>{t('onboardingStepDescribe')}</strong><small>{sendBinding
              ? t('onboardingStepDescribeDesc', { key: formatShortcut(sendBinding, desktopShortcutPlatform()) })
              : t('onboardingStepDescribeButton')}</small></div>
          </li>
          <li>
            <span><Check size={18} aria-hidden="true" /></span>
            <div><strong>{t('onboardingStepResult')}</strong><small>{t('onboardingStepResultDesc')}</small></div>
          </li>
        </ol>

        <div className="first-launch-onboarding-actions">
          <EGButton variant="primary" type="button" className="btn btn-primary first-launch-onboarding-cta" onClick={connect}>{t('onboardingConnectCta')}</EGButton>
          <EGButton variant="text" type="button" className="btn-ghost first-launch-onboarding-skip" onClick={skip}>{t('onboardingEnterWorkbench')}</EGButton>
        </div>

        <div className="first-launch-onboarding-examples">
          <span className="first-launch-onboarding-examples-label">{t('onboardingExamplesLabel')}</span>
          <div className="first-launch-onboarding-examples-chips">
            {examplePrompts.map((prompt, index) => (
              <EGButton variant="secondary" type="button" key={prompt} className="first-launch-onboarding-example-chip" onClick={() => tryExample(prompt, index)}>{prompt}</EGButton>
            ))}
          </div>
        </div>
      </div>
      <footer className="first-launch-onboarding-footer">EastGenesis · {zh ? '多厂商 AI 工作桌面' : 'AI workspace for multiple providers'}</footer>
    </div>
  )
}
