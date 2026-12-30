import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { HeaderIcon } from './ChatHeaderIcons'
import { EGButton, EGTextarea } from '../design-system'
import ComposerMenu from './composer/ComposerMenu'
import ComposerAction from './composer/ComposerAction'
import ComposerOverflowNotice from './composer/ComposerOverflowNotice'
import { sessionRoutingForm, sessionRoutingLabel } from './composer/session-routing-form'
import { modelOptionsForProvider, useStore, type SessionState } from '../store'
import { useT } from '../i18n'
import { matchesDesktopShortcut } from '../desktop-keyboard'
import { useKeyLayer } from '../hooks/use-focus-trap'
import type { DocumentAttachmentView, ImageAttachmentView, SendMessagePayload } from '../../../shared/types'
import DocumentAttachmentTray from './DocumentAttachmentTray'
import ImageAttachmentTray from './ImageAttachmentTray'
import { OutboundContextPreview, OutboundContextWarning, useOutboundContextPreview } from './OutboundContextPreview'
import {
  filterCommandItems,
  type CommandDescriptor
} from '../commands'
import { useExperienceProjection } from './experience/ExperienceProjection'
import {
  projectedComposerCommands,
  shouldLoadProjectedPluginRegistry
} from './experience/projectedComposerCommands'
import { useComposerSubmission } from './composer/useComposerSubmission'
import { useSessionComposerDraft } from './composer/useSessionComposerDraft'
import { useSessionInputs } from './composer/useSessionInputs'
import { sessionInputIntent, sessionRequirementRevisionText } from './composer/session-input-intent'
import SessionInputQueue from './composer/SessionInputQueue'
import SessionFollowUpSelect from './composer/SessionFollowUpSelect'
import SessionModelPicker from './composer/SessionModelPicker'
import TaskRequirementRevision from './experience/TaskRequirementRevision'
import PreparationPermission from './composer/PreparationPermission'
import TaskExecutionAuthority from './composer/TaskExecutionAuthority'
import './composer/session-inputs.css'
import { useAutosizeTextarea } from './useAutosizeTextarea'
import { COMPOSER_DRAFTS_DELETED_EVENT, draftWriteFailed, exceedsComposerStorageLimit, isDeletedComposerDraft, recoveredComposerDraft, subscribeDraftPersistence } from '../store/composer-draft-persistence'
import VoiceDraftInput from './VoiceDraftInput'
import { PendingChargeTasks } from './workbench/PendingChargeTasks'
import { DesktopAssistButton } from './desktop-assist/DesktopAssist'
import { ComposerSurface, ComposerToolbar, ComposerModelLabel } from './composer/ComposerSurface'
import { lastTurnWasLocalReview } from './experience/task-display'
import { COMPOSER_DRAFT_ADDED_EVENT, takeComposerDraftAdditions } from '../store/composer-draft-inbox'
import { cancelPendingComposerRecovery, clearComposerOverflow, composerOverflow, subscribeComposerOverflow } from '../store/composer-send-recovery'

interface Mention {
  start: number
  query: string
}

interface ComposerImageAttachment extends ImageAttachmentView {
  name: string
  previewUrl?: string
}

// The shared empty arrays are immutable by convention. Regenerating them on
// each render schedules another preview every time the previous one resolves.
const NO_IMAGES: ComposerImageAttachment[] = []
const NO_DOCUMENTS: DocumentAttachmentView[] = []

function useComposerOutboundPreview(
  sessionId: string | null,
  session: SessionState | undefined,
  text: string,
  attachments: ComposerImageAttachment[],
  documents: DocumentAttachmentView[],
  overflowId?: string
) {
  const meta = session?.meta
  const failover = useStore(state => state.settings.failoverEnabled)
  const provider = useStore(state => state.providers.find(item => item.id === meta?.providerId))
  const revision = useStore(state => state.projectWorkspaces.find(item => item.id === (meta?.workspaceId ?? meta?.projectId))?.revision)
  const images = useMemo(
    () => attachments.map<ImageAttachmentView>(({ name: _name, previewUrl: _previewUrl, ...image }) => image),
    [attachments]
  )
  const receiverKey = JSON.stringify([
    meta?.createdAt, meta?.providerId, meta?.model, meta?.projectId, meta?.workspaceId, meta?.engine, meta?.routingScope,
    meta?.routingControl, meta?.modelChange?.digest, meta?.modelRoutingDecision?.decisionDigest,
    session?.effectiveModel, session?.lastRouteSeq, failover, revision, overflowId,
    provider?.engine, provider?.baseUrl, provider?.name, provider?.openaiProtocol, provider?.models,
    provider?.createdAt, provider?.configuredKeyId, provider?.activeKeyId, provider?.credentialRoutingMode,
    provider?.authMode, provider?.ready, provider?.credentialSelectable, provider?.authorization?.accountId,
    provider?.authorization?.method, provider?.authorization?.status, provider?.authorization?.accountRoutingMode,
    provider?.advancedConfig?.endpoints, provider?.advancedConfig?.appBindings,
    provider?.advancedConfig?.modelProfiles?.map(({ model, aliases }) => [model, aliases])
  ])
  return useOutboundContextPreview({ sessionId, receiverKey, providerId: meta?.providerId, model: meta?.model, text, images, documents })
}

/** 定位光标处正在输入的 @提及(@ 在行首或空白后,且其后无空白) */
function getMention(text: string, caret: number): Mention | null {
  let i = caret - 1
  while (i >= 0) {
    const ch = text[i]
    if (ch === '@') {
      if (i === 0 || /\s/.test(text[i - 1])) {
        const query = text.slice(i + 1, caret)
        if (/\s/.test(query)) return null
        return { start: i, query }
      }
      return null
    }
    if (/\s/.test(ch)) return null
    i--
  }
  return null
}

function isSupportedImageFile(file: File): boolean {
  const type = file.type.toLowerCase()
  if (['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)) return true
  return /\.(png|jpe?g|gif|webp)$/i.test(file.name)
}

function clipboardImageFiles(data: DataTransfer): File[] {
  const files = [...data.files].filter(isSupportedImageFile)
  if (files.length > 0) return files
  return [...data.items].flatMap((item) => {
    if (item.kind !== 'file') return []
    const file = item.getAsFile()
    return file && isSupportedImageFile(file) ? [file] : []
  })
}

function filePath(file: File): string | undefined {
  try {
    return window.agentDesk.pathForFile(file) || undefined
  } catch {
    return (file as File & { path?: string }).path
  }
}

let imageAttachmentDrafts: Record<string, ComposerImageAttachment[]> = {}
let documentAttachmentDrafts: Record<string, DocumentAttachmentView[]> = {}

export default function Composer({ running, onModelRequest, modelOpen }: {
  running: boolean
  onModelRequest?(sessionId: string | null): void
  modelOpen?: boolean
}): React.JSX.Element {
  const t = useT()
  const projection = useExperienceProjection()
  const sendMessage = useStore((s) => s.sendMessage)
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
  const theme = useStore((s) => s.settings.theme)
  const zh = useStore((s) => s.settings.language === 'zh')
  const activeId = useStore((s) => s.activeId)
  const [text, setText, clearSubmitted] = useSessionComposerDraft(activeId)
  const recovery = recoveredComposerDraft(activeId)
  const overflow = useSyncExternalStore(subscribeComposerOverflow, () => composerOverflow(activeId))
  const overflowNoticeId = useId()
  const unsaved = useSyncExternalStore(subscribeDraftPersistence, () => !!activeId && draftWriteFailed(activeId))
  const activeSession = useStore((s) => (s.activeId ? s.sessions[s.activeId] : undefined))
  const afterLocalReview = !!activeSession && lastTurnWasLocalReview(activeSession.items)
  const interrupt = useStore(s => s.interrupt)
  const routing = sessionRoutingForm(activeSession?.meta)
  const localPlan = activeSession?.meta.providerId === '' && activeSession.meta.taskStrategy === 'plan'
  const modelLabel = localPlan ? (zh ? '选择模型' : 'Choose model') : routing.kind === 'auto'
    ? (routing.scope?.kind ?? activeSession?.meta.routingScope) === 'global'
      ? (zh ? '跨厂商自动' : 'Across providers')
      : (zh ? '厂商内自动' : 'In provider')
    : activeSession ? sessionRoutingLabel(activeSession.meta, zh) : t('autoRoute')
  const providers = useStore((s) => s.providers)
  const pluginRegistry = useStore((s) => s.workbench.pluginRegistry)
  const pluginRegistryLoading = useStore((s) => s.workbench.pluginRegistryLoading)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewUrls = useRef(new Set<string>())
  const slashRegistryScanKey = useRef<string | null>(null)

  const [mention, setMention] = useState<Mention | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [activeIndex, setActiveIndex] = useState(0)
  const [slashIndex, setSlashIndex] = useState(0)
  const [attachmentsBySession, setAttachmentsBySession] = useState<Record<string, ComposerImageAttachment[]>>(
    () => imageAttachmentDrafts
  )
  const [documentsBySession, setDocumentsBySession] = useState<Record<string, DocumentAttachmentView[]>>(
    () => documentAttachmentDrafts
  )
  const [issue, setIssue] = useState<{ sessionId: string | null; message: string }>()
  const [ocrBusyId, setOcrBusyId] = useState<string | null>(null)
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [modelRequestSessionId, setModelRequestSessionId] = useState<string | null>(null)
  const modelExpanded = modelOpen ?? (!!activeId && modelRequestSessionId === activeId)
  const [requirementRevision, setRequirementRevision] = useState<{ sessionId: string; text: string }>()
  const currentSessionId = useRef(activeId)
  currentSessionId.current = activeId
  const attachmentError = issue?.sessionId === activeId ? issue.message : null
  const setAttachmentError = (message: string | null): void => {
    if (currentSessionId.current === activeId) setIssue(message ? { sessionId: activeId, message } : undefined)
  }
  const attachments = (activeId && attachmentsBySession[activeId]) || NO_IMAGES
  const documents = (activeId && documentsBySession[activeId]) || NO_DOCUMENTS
  const attachmentCount = attachments.length + documents.length
  const attachLabel = attachmentCount > 1
    ? t('outboundAddAttachmentCount', { n: attachmentCount }) : t('addAttachment')
  const sessionInputs = useSessionInputs(activeId, running)
  const hasPendingInputs = sessionInputs.records.some((record) => !['applied', 'requirements_applied', 'goal_revised', 'cancelled'].includes(record.phase))
  const localInput = sessionInputIntent(text, attachments.length > 0 || documents.length > 0) !== 'message'
  const documentOnlyPrompt = t('documentOnlyPrompt')
  const outbound = useComposerOutboundPreview(activeId, activeSession,
    text.trim() || (documents.length > 0 ? documentOnlyPrompt : ''), attachments, documents,
    overflow?.detail?.messageId ?? overflow?.unverifiedId ?? overflow?.routingId)
  useAutosizeTextarea(textareaRef, text)

  useEffect(() => {
    if (!activeId) return
    const receive = (): void => {
      const additions = takeComposerDraftAdditions(activeId)
      if (!additions.length) return
      cancelPendingComposerRecovery(activeId)
      const extraText = additions.map(item => item.payload.text.trim()).filter(Boolean).join('\n\n')
      if (extraText) setText(current => [current.trimEnd(), extraText].filter(Boolean).join('\n\n'))
      setAttachmentsBySession(current => {
        const existing = current[activeId] ?? []
        const seen = new Set(existing.map(item => item.id))
        const incoming = additions.flatMap(item => (item.payload.images ?? []).flatMap(image => {
          if (seen.has(image.id)) return []
          seen.add(image.id)
          return [{ ...image, name: item.imageNames?.[image.id] ?? (zh ? '窗口截图' : 'Window screenshot'), previewUrl: item.imagePreviews?.[image.id] }]
        }))
        if (!incoming.length) return current
        const next = { ...current, [activeId]: [...existing, ...incoming] }
        imageAttachmentDrafts = next
        return next
      })
      setDocumentsBySession(current => {
        const existing = current[activeId] ?? []
        const seen = new Set(existing.map(item => item.id))
        const incoming = additions.flatMap(item => (item.payload.documents ?? []).filter(document => {
          if (seen.has(document.id)) return false
          seen.add(document.id); return true
        }))
        if (!incoming.length) return current
        const next = { ...current, [activeId]: [...existing, ...incoming] }
        documentAttachmentDrafts = next
        return next
      })
      textareaRef.current?.focus()
    }
    receive()
    window.addEventListener(COMPOSER_DRAFT_ADDED_EVENT, receive)
    return () => window.removeEventListener(COMPOSER_DRAFT_ADDED_EVENT, receive)
  }, [activeId, setText, zh])

  useEffect(() => {
    imageAttachmentDrafts = attachmentsBySession
  }, [attachmentsBySession])

  useEffect(() => {
    documentAttachmentDrafts = documentsBySession
  }, [documentsBySession])

  useEffect(() => {
    const clear = (): void => {
      for (const [id, items] of Object.entries(imageAttachmentDrafts)) {
        if (!isDeletedComposerDraft(id)) continue
        for (const item of items) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl)
        delete imageAttachmentDrafts[id]
      }
      for (const id of Object.keys(documentAttachmentDrafts)) if (isDeletedComposerDraft(id)) delete documentAttachmentDrafts[id]
      setAttachmentsBySession({ ...imageAttachmentDrafts })
      setDocumentsBySession({ ...documentAttachmentDrafts })
    }
    window.addEventListener(COMPOSER_DRAFTS_DELETED_EVENT, clear)
    return () => window.removeEventListener(COMPOSER_DRAFTS_DELETED_EVENT, clear)
  }, [])

  // 拉取文件建议(mention 变化时)
  useEffect(() => {
    if (!mention || !activeId) {
      setSuggestions([])
      return
    }
    let cancelled = false
    void window.agentDesk.suggestFiles(activeId, mention.query).then((files) => {
      if (!cancelled) {
        setSuggestions(files)
        setActiveIndex(0)
      }
    })
    return () => {
      cancelled = true
    }
  }, [mention?.query, activeId]) // eslint-disable-line react-hooks/exhaustive-deps -- only the parsed query affects suggestions

  const mentionOpen = mention !== null && suggestions.length > 0
  const slashQuery = text.startsWith('/') && !text.includes('\n') ? text.slice(1).trim().toLowerCase() : null
  const slashCommands: CommandDescriptor[] = projectedComposerCommands({
    projection,
    slashQuery,
    pluginItems: pluginRegistry?.items ?? [],
    pluginHandlers: { sendPluginRegistryItemToAgent, dispatchPluginAgent },
    commandContext: {
      t,
      modelOptions: modelOptionsForProvider(
        providers,
        activeSession?.meta.providerId ?? '',
        t('autoRoute'),
        activeSession?.meta.model
      ),
      theme,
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
    }
  })
  const slashMatches = slashQuery === null ? [] : filterCommandItems(slashQuery, slashCommands)
  const slashOpen = slashQuery !== null && slashMatches.length > 0
  const activeSlash = useRef<HTMLButtonElement>(null)
  const activeMention = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const row = slashOpen ? activeSlash.current : activeMention.current
    const popup = row?.parentElement
    if (!row || !popup) return
    // Scroll only the popup, keeping the caret and the surrounding conversation in place.
    if (row.offsetTop < popup.scrollTop) popup.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > popup.scrollTop + popup.clientHeight) {
      popup.scrollTop = row.offsetTop + row.offsetHeight - popup.clientHeight
    }
  }, [slashOpen, slashIndex, mentionOpen, activeIndex])

  useEffect(() => {
    if (!shouldLoadProjectedPluginRegistry(projection, slashQuery) || pluginRegistryLoading) return
    const key = activeId ?? '__no_session__'
    if (slashRegistryScanKey.current === key && pluginRegistry) return
    slashRegistryScanKey.current = key
    void loadPluginRegistryForSlash()
  }, [activeId, loadPluginRegistryForSlash, pluginRegistry, pluginRegistryLoading, projection, slashQuery])

  useEffect(() => {
    setSlashIndex(0)
  }, [slashQuery])

  const syncMention = (el: HTMLTextAreaElement): void => {
    setMention(getMention(el.value, el.selectionStart ?? el.value.length))
  }

  const runSlashCommand = (cmd: CommandDescriptor): void => {
    setText('')
    setMention(null)
    setSuggestions([])
    cmd.run?.()
    if (cmd.insert) setText(cmd.insert)
  }

  const revokePreview = (url: string | undefined): void => {
    if (!url) return
    URL.revokeObjectURL(url)
    previewUrls.current.delete(url)
  }

  const clearAttachments = (): void => {
    for (const attachment of attachments) revokePreview(attachment.previewUrl)
    if (!activeId) return
    // An addition may arrive from a different panel while IPC is pending.
    if (attachments.length) setAttachmentsBySession(current => ({
      ...current, [activeId]: (current[activeId] ?? []).filter(item => !attachments.includes(item))
    }))
    if (documents.length) setDocumentsBySession(current => ({
      ...current, [activeId]: (current[activeId] ?? []).filter(item => !documents.includes(item))
    }))
  }

  const localSubmission = localInput || (!documents.length && !attachments.length &&
    slashCommands.some(command => command.title.toLowerCase() === text.trim().toLowerCase()))
  const saving = !localSubmission && (running || hasPendingInputs)
  // If a capacity refusal races the task status, a saved recovery draft must
  // never arm the user's normal automatic follow-up behavior.
  const manualOnly = saving && (sessionInputs.behavior === 'manual' || outbound.manifest?.blocked === true ||
    (!!overflow && !overflow.staged))
  const restrictedDraft = documents.some(document => document.dataClass === 'S3')
  const submissionBlocked = !activeId || !activeSession ||
    (!localSubmission && (localPlan || (!sessionInputs.ready && !!sessionInputs.error) ||
      (!manualOnly && (restrictedDraft || (!outbound.pending && !outbound.allowed)))))
  const needsCheck = !localSubmission && (!sessionInputs.ready || (!manualOnly && outbound.pending))
  // A click/Enter is good for this exact payload and decision only. Replacing
  // it or switching from send to save must not authorize a different action.
  const submission = useMemo(() => ({}), [
    outbound.request, text, running, hasPendingInputs, manualOnly, sessionInputs.behavior, sessionInputs.preferenceRevision,
    localSubmission, uploadingAttachment, overflow, recovery
  ])
  const activeSubmission = useRef<object | undefined>(submission)
  useLayoutEffect(() => {
    activeSubmission.current = submission
    return () => { activeSubmission.current = undefined }
  }, [submission])
  const stillCurrent = (): boolean => activeSubmission.current === submission &&
    recoveredComposerDraft(activeId) === recovery && (!recovery || recovery.text === text)
  const [pendingSubmission, setPendingSubmission] = useState<object>()
  const checking = pendingSubmission === submission
  useKeyLayer({ active: checking, onEsc: () => setPendingSubmission(undefined) })
  const checkedPayload = (payload: SendMessagePayload): SendMessagePayload => {
    if (!stillCurrent()) throw new Error(zh ? '草稿或接收方已变化，请核对后重试。' : 'Draft or receiver changed. Review before trying again.')
    return manualOnly ? payload : { ...payload, outboundPreviewDigest: outbound.manifest?.outboundPreviewDigest }
  }
  const { attachmentsDisabled, sendDisabled, submit: submitWithHelper } = useComposerSubmission({
    attachments,
    documents,
    running,
    uploadingAttachment,
    text,
    documentOnlyPrompt,
    slashCommands,
    runSlashCommand,
    sendMessage: (payload) => hasPendingInputs ? sessionInputs.queue(checkedPayload(payload), manualOnly, stillCurrent) : sendMessage(checkedPayload(payload), activeId ?? undefined, {
      text, images: attachments.map(({ previewUrl: _url, ...image }) => image), documents
    }),
    queueMessage: (payload) => sessionInputs.queue(checkedPayload(payload), manualOnly, stillCurrent),
    runLocalControl: async (text) => {
      const intent = sessionInputIntent(text)
      if (intent === 'message') return false
      if (!activeId) throw new Error('请先选择当前任务')
      if (intent === 'pause') await useStore.getState().interrupt(activeId)
      if (intent === 'model') (onModelRequest ?? setModelRequestSessionId)(activeId)
      if (intent === 'requirements') setRequirementRevision({ sessionId: activeId, text: sessionRequirementRevisionText(text) ?? text })
      return true
    },
    onAccepted: () => {
      // The live refusal can arrive after acceptance but before this callback.
      // Keep the restored text and both attachment trays together, even when
      // a retry used the exact same words as the previous submission.
      const latest = recoveredComposerDraft(activeId)
      if (latest && (latest !== recovery || latest.text !== text)) return
      // This setter is bound to the submitted Session, including after navigation.
      clearSubmitted(text)
      clearAttachments()
      if (activeId && overflow && !overflow.staged) clearComposerOverflow(activeId, overflow)
      if (currentSessionId.current === activeId) {
        setMention(null)
        setSuggestions([])
      }
    },
    onError: (message) => {
      if (currentSessionId.current !== activeId) return
      setAttachmentError(message || null)
      // A rejection can mean another window changed the selected receiver.
      // Refresh the check only. Never replay the failed click.
      if (message && !manualOnly) outbound.retry()
    }
  })

  useEffect(() => {
    if (!pendingSubmission || (checking && needsCheck && !submissionBlocked)) return
    setPendingSubmission(undefined)
    if (checking && !sendDisabled && !submissionBlocked && (manualOnly || outbound.allowed)) void submitWithHelper()
  }, [pendingSubmission, checking, needsCheck, submissionBlocked, sendDisabled, manualOnly, outbound.allowed, submitWithHelper])

  const submit = async (): Promise<void> => {
    if (sendDisabled || submissionBlocked || checking) return
    if (needsCheck) {
      setPendingSubmission(submission)
      outbound.checkNow()
      return
    }
    await submitWithHelper()
  }

  const addFiles = async (files: Iterable<File>): Promise<void> => {
    if (!activeId) {
      setAttachmentError(t('attachmentSessionRequired'))
      return
    }
    const targetSessionId = activeId
    const selected = [...files]
    if (selected.length === 0) {
      setAttachmentError(t('attachmentNothingSelected'))
      return
    }
    cancelPendingComposerRecovery(targetSessionId)
    setAttachmentError(null)
    setUploadingAttachment(true)
    try {
      for (const file of selected) {
        const localPath = filePath(file)
        if (!isSupportedImageFile(file)) {
          if (!localPath) {
            setAttachmentError(t('documentPathUnavailable', { name: file.name }))
            continue
          }
          const result = await window.agentDesk.copyDocumentAttachment(targetSessionId, localPath)
          if (!result.ok) {
            setAttachmentError(`${file.name}: ${result.error}`)
            if (result.effectStatus === 'waiting_reconciliation') await useStore.getState().refreshTaskSnapshots()
            continue
          }
          setDocumentsBySession((current) => {
            const existing = current[targetSessionId] ?? []
            if (existing.some((item) => item.id === result.id)) return current
            return { ...current, [targetSessionId]: [...existing, result] }
          })
          continue
        }

        const previewUrl = URL.createObjectURL(file)
        previewUrls.current.add(previewUrl)
        const result = localPath
          ? await window.agentDesk.copyImageAttachment(targetSessionId, localPath)
          : await window.agentDesk.saveImageAttachmentBytes(targetSessionId, {
              data: await file.arrayBuffer(),
              mime: file.type || undefined
            })
        if (!result.ok) {
          revokePreview(previewUrl)
          setAttachmentError(result.error)
          if (result.effectStatus === 'waiting_reconciliation') await useStore.getState().refreshTaskSnapshots()
          continue
        }

        setAttachmentsBySession((current) => {
          const existing = current[targetSessionId] ?? []
          if (existing.some((item) => item.id === result.id)) {
            revokePreview(previewUrl)
            return current
          }
          return {
            ...current,
            [targetSessionId]: [...existing, {
              ...result,
              name: file.name || `${result.id.slice(0, 8)}.${result.mime.split('/')[1] ?? 'image'}`,
              previewUrl
            }]
          }
        })
      }
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : String(error))
    } finally {
      setUploadingAttachment(false)
    }
  }

  const attachSuggestedFile = async (path: string): Promise<void> => {
    if (!activeId) return
    const targetSessionId = activeId
    cancelPendingComposerRecovery(targetSessionId)
    setAttachmentError(null)
    setUploadingAttachment(true)
    try {
      if (/\.(png|jpe?g|gif|webp)$/i.test(path)) {
        const result = await window.agentDesk.copyImageAttachment(targetSessionId, path)
        if (!result.ok) {
          setAttachmentError(result.error)
          if (result.effectStatus === 'waiting_reconciliation') await useStore.getState().refreshTaskSnapshots()
          return
        }
        setAttachmentsBySession((current) => {
          const existing = current[targetSessionId] ?? []
          if (existing.some((item) => item.id === result.id)) return current
          return { ...current, [targetSessionId]: [...existing, { ...result, name: path }] }
        })
        return
      }
      const result = await window.agentDesk.copyDocumentAttachment(targetSessionId, path)
      if (!result.ok) {
        setAttachmentError(result.error)
        if (result.effectStatus === 'waiting_reconciliation') await useStore.getState().refreshTaskSnapshots()
        return
      }
      setDocumentsBySession((current) => {
        const existing = current[targetSessionId] ?? []
        if (existing.some((item) => item.id === result.id)) return current
        return { ...current, [targetSessionId]: [...existing, result] }
      })
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : String(error))
    } finally {
      setUploadingAttachment(false)
    }
  }

  /** OCR:提取附件文字,插到输入框光标处;失败时如实提示(不伪造) */
  const runOcr = async (attachmentId: string): Promise<void> => {
    if (!activeId) return
    const target = attachments.find((item) => item.id === attachmentId)
    if (!target) return
    setOcrBusyId(attachmentId)
    setAttachmentError(null)
    try {
      const result = await window.agentDesk.ocrImageAttachment(activeId, target.path)
      if (!result.ok || !result.text) {
        setAttachmentError(result.error || 'OCR 未识别到文字')
        return
      }
      setText((current) =>
        current
          ? `${current}\n\n[图片 ${target.name} OCR]\n${result.text}`
          : `[图片 ${target.name} OCR]\n${result.text}`
      )
    } catch (err) {
      setAttachmentError(err instanceof Error ? err.message : String(err))
    } finally {
      setOcrBusyId(null)
    }
  }
  const applySuggestion = (path: string): void => {
    if (!mention) return
    const el = textareaRef.current
    const caret = el?.selectionStart ?? text.length
    const before = text.slice(0, mention.start)
    const after = text.slice(caret)
    const inserted = `@${path} `
    const next = before + inserted + after
    setText(next)
    setMention(null)
    setSuggestions([])
    void attachSuggestedFile(path)
    // 光标移到插入内容之后
    requestAnimationFrame(() => {
      if (el) {
        const pos = before.length + inserted.length
        el.focus()
        el.setSelectionRange(pos, pos)
      }
    })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    if (slashOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSlashIndex((i) => (i + 1) % slashMatches.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        runSlashCommand(slashMatches[slashIndex] ?? slashMatches[0])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setText('')
        return
      }
    }
    if (mentionOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIndex((i) => (i + 1) % suggestions.length)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        applySuggestion(suggestions[activeIndex])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMention(null)
        return
      }
    }
    if (matchesDesktopShortcut(e.nativeEvent, 'sendMessage', useStore.getState().settings.desktopShortcuts)) {
      e.preventDefault()
      void submit()
    }
  }

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = clipboardImageFiles(e.clipboardData)
    if (files.length === 0) return
    e.preventDefault()
    void addFiles(files)
  }

  const onDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    setDragActive(false)
    void addFiles(e.dataTransfer.files)
  }

  return (
    <div
      className={`composer ${dragActive ? 'composer-drag-active' : ''}`}
      onDragEnter={(e) => {
        e.preventDefault()
        setDragActive(true)
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setDragActive(false)
      }}
      onDrop={onDrop}
    >
      {slashOpen && (
        <div className="slash-popup">
          <div className="mention-hint">{t('slashHint')}</div>
          {slashMatches.map((cmd, i) => (
            <EGButton bare
              key={cmd.id}
              ref={i === slashIndex ? activeSlash : undefined}
              title={cmd.hint}
              className={`slash-item ${i === slashIndex ? 'active' : ''}`}
              onMouseMove={() => setSlashIndex(i)}
              onClick={() => runSlashCommand(cmd)}
            >
              <span className="slash-title">{cmd.title}</span>
              <span className="slash-desc">{cmd.hint}</span>
            </EGButton>
          ))}
        </div>
      )}
      {mentionOpen && (
        <div className="mention-popup">
          <div className="mention-hint">{zh ? '@ 引用文件 · ↑↓ 选择 · Enter 插入' : '@ files · ↑↓ choose · Enter insert'}</div>
          {suggestions.map((path, i) => (
            <EGButton bare
              key={path}
              ref={i === activeIndex ? activeMention : undefined}
              title={path}
              className={`mention-item ${i === activeIndex ? 'active' : ''}`}
              onMouseMove={() => setActiveIndex(i)}
              onClick={() => applySuggestion(path)}
            >
              {path}
            </EGButton>
          ))}
        </div>
      )}
      <div className="composer-extras">
        {(running || documents.length > 0 || attachments.length > 0) && (
          <div className="composer-draft-tools">
            {running && <SessionFollowUpSelect value={sessionInputs.behavior} onChange={sessionInputs.setBehavior} zh={zh} />}
            {(documents.length > 0 || attachments.length > 0) && <div className="composer-attachments">
              <DocumentAttachmentTray
                attachments={documents}
                disabled={attachmentsDisabled}
                onRemove={(id) => {
                  if (!activeId) return
                  setDocumentsBySession((current) => ({
                    ...current,
                    [activeId]: (current[activeId] ?? []).filter((item) => item.id !== id)
                  }))
                }}
              />
              <ImageAttachmentTray
                attachments={attachments.map((attachment) => ({
                  id: attachment.id,
                  name: attachment.name,
                  bytes: attachment.bytes,
                  thumbnailUrl: attachment.previewUrl,
                  mimeType: attachment.mime
                }))}
                disabled={attachmentsDisabled}
                ocrBusyId={ocrBusyId}
                onOcr={(id) => void runOcr(id)}
                onRemove={(id) =>
                  activeId && setAttachmentsBySession((current) => {
                    const existing = current[activeId] ?? []
                    const target = existing.find((item) => item.id === id)
                    revokePreview(target?.previewUrl)
                    return { ...current, [activeId]: existing.filter((item) => item.id !== id) }
                  })
                }
              />
            </div>}
          </div>
        )}
        {attachmentError && <div className="composer-error">{attachmentError}</div>}
        {attachmentError && activeId && <PendingChargeTasks key={activeId} sessionId={activeId} error={attachmentError} zh={zh} />}
        {activeSession?.meta.executionEnvironment?.kind === 'wsl' && <div className="settings-hint" data-task-execution-environment="wsl">
          WSL2 · {activeSession.meta.executionEnvironment.distribution} · {activeSession.meta.executionEnvironment.guestCwd}
        </div>}
        <SessionInputQueue
          zh={zh}
          records={sessionInputs.records} running={running} busy={sessionInputs.busy} error={sessionInputs.error}
          onApply={sessionInputs.apply} onCancel={sessionInputs.cancel} onRefresh={sessionInputs.refresh}
        />
        {modelRequestSessionId && modelRequestSessionId === activeId && <SessionModelPicker
          key={activeId} sessionId={activeId} onClose={() => setModelRequestSessionId(null)} />}
        {requirementRevision?.sessionId === activeId && <TaskRequirementRevision key={activeId}
          sessionId={requirementRevision.sessionId} initialText={requirementRevision.text} onClose={() => setRequirementRevision(undefined)} />}
      </div>
      <OutboundContextWarning preview={outbound} localPlan={localPlan}
        hasDraft={Boolean(text.trim() || attachments.length || documents.length)} />
      {activeId && <ComposerOverflowNotice key={activeId} sessionId={activeId} notice={overflow} unsaved={unsaved} id={overflowNoticeId}
        input={textareaRef} text={text} images={attachments} documents={documents} zh={zh} busy={attachmentsDisabled || checking}
        onModel={() => (onModelRequest ?? setModelRequestSessionId)(activeId)} />}
      <ComposerSurface surface="composer">
        {/* The shared attachment button opens this hidden native file picker. */}
        <input
          ref={fileInputRef}
          className="composer-file-input"
          type="file"
          multiple
          accept="image/png,image/jpeg,image/gif,image/webp,text/*,.md,.mdx,.json,.jsonl,.yaml,.yml,.toml,.xml,.csv,.tsv,.js,.jsx,.ts,.tsx,.css,.scss,.html,.py,.go,.rs,.java,.kt,.kts,.c,.h,.cpp,.hpp,.cs,.sh,.ps1,.sql"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            void addFiles(event.currentTarget.files ?? [])
            event.currentTarget.value = ''
          }}
        />
        <EGTextarea
          ref={textareaRef}
          aria-describedby={overflow || unsaved || exceedsComposerStorageLimit(text) || (text && recovery?.text === text) ? overflowNoticeId : undefined}
          aria-label={running ? t('composerSaveAddition') : zh ? '追问' : 'Follow up'}
          className="composer-input"
          placeholder={running ? sessionInputs.behavior === 'queue'
            ? zh ? '补充要求，本轮结束后自动继续…' : 'Add a follow-up for the next turn…'
            : sessionInputs.behavior === 'pause_and_apply'
              ? zh ? '补充要求，安全暂停后应用…' : 'Add a follow-up to apply after a safe pause…'
              : zh ? '保存补充要求，稍后手动继续…' : 'Save an addition to continue manually…'
            : afterLocalReview ? (zh ? '写下你的选择，可注明事项编号和具体值…' : 'Enter your choice, including the item ID and value if applicable…')
              : t('composerPlaceholder')}
          value={text}
          rows={1}
          onChange={(e) => {
            setText(e.target.value)
            syncMention(e.target)
          }}
          onKeyUp={(e) => {
            // Edits are handled by onChange. Only caret navigation can reopen a dismissed @ suggestion here.
            if (!e.nativeEvent.isComposing && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
              syncMention(e.currentTarget)
            }
          }}
          onClick={(e) => syncMention(e.currentTarget)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          data-composer-autosize="true"
          autoFocus
        />
        <ComposerToolbar surface="composer">
          <EGButton variant="ghost" className="composer-attach"
            aria-label={attachLabel} title={attachLabel}
            data-attachment-count={attachmentCount > 1 ? attachmentCount : undefined}
            disabled={!activeId || attachmentsDisabled} onClick={() => fileInputRef.current?.click()}
            icon={<HeaderIcon name="attach" />} />
          {activeId && <ComposerMenu className="composer-permission-menu" label={zh ? '权限' : 'Permissions'}
            trigger={<><HeaderIcon name="permissions" /><span>{zh ? '权限' : 'Permissions'}</span></>}>
            <div className="composer-permission-popover">
              <PreparationPermission key={activeId} sessionId={activeId} running={running} />
              <TaskExecutionAuthority key={`authority:${activeId}`} sessionId={activeId} running={running} />
            </div>
          </ComposerMenu>}
          {activeSession &&
            <ComposerMenu className={outbound.pending ? 'composer-context-checking' : 'composer-context-menu'}
              label={outbound.pending ? t('outboundChecking') : zh ? '会话上下文与本次外发' : 'Session context and outbound preview'}
              trigger={<><HeaderIcon name="context" /><span data-pressure={activeSession.meta.contextPressure}>
                {zh ? '上下文' : 'Context'}{outbound.pending ? '…' : ''}
              </span></>}>
              <OutboundContextPreview meta={activeSession.meta} compressed={activeSession.hasContextCompression} preview={outbound} />
            </ComposerMenu>}
          <EGButton bare type="button" className="composer-model-trigger"
            aria-label={`${zh ? '选择模型与路由' : 'Choose model and routing'} · ${modelLabel}`} title={modelLabel}
            disabled={!activeId} aria-expanded={modelExpanded}
            onClick={() => activeId && (onModelRequest ?? setModelRequestSessionId)(modelExpanded ? null : activeId)}>
            <ComposerModelLabel label={modelLabel} />
          </EGButton>
          {activeId && <DesktopAssistButton key={`desktop-${activeId}`} text={text} model={activeSession?.meta.model}
            providerId={activeSession?.meta.providerId} disabled={attachmentsDisabled || running}/>}
          {activeId && <VoiceDraftInput key={activeId} contextId={activeId}
            disabled={attachmentsDisabled}
            onOpenSettings={() => useStore.getState().setShowSettings(true, 'voice')}
            onInsert={transcript => {
              if (currentSessionId.current !== activeId) return
              setText(current => current ? `${current}\n${transcript}` : transcript)
              textareaRef.current?.focus()
            }} />}
          {running && <ComposerAction surface="composer" action="stop" onClick={() => {
            setPendingSubmission(undefined)
            void interrupt()
          }} />}
          {(!running || text.trim() || attachments.length > 0 || documents.length > 0 || uploadingAttachment) &&
            <ComposerAction surface="composer" action={saving ? 'save' : 'send'}
              labelOverride={checking ? t('outboundCheckingShort') : manualOnly ? t('outboundSaveOnly')
                : needsCheck && !saving && !restrictedDraft ? t('outboundCheckAndSend') : undefined}
              busy={uploadingAttachment || checking}
              onClick={() => void submit()}
              disabled={sendDisabled || submissionBlocked} />}
        </ComposerToolbar>
      </ComposerSurface>
    </div>
  )
}
