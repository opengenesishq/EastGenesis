import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  DocumentAttachmentView,
  ImageAttachmentView,
  OutboundContextManifest,
  SessionMeta
} from '../../../shared/types'
import { EGButton, EGContextBar } from '../design-system'
import { useT } from '../i18n'
import SessionSourceReview from './composer/SessionSourceReview'

interface OutboundPreviewInput {
  sessionId: string | null
  receiverKey: string
  providerId?: string
  model?: string
  text: string
  images: ImageAttachmentView[]
  documents: DocumentAttachmentView[]
}

type PreviewResult = {
  request: OutboundPreviewInput
  manifest?: OutboundContextManifest
  error?: 'outboundCheckFailed' | 'outboundCheckTimeout'
}

function matchesDraft(manifest: OutboundContextManifest, request: OutboundPreviewInput): boolean {
  if (manifest.sessionId !== request.sessionId || typeof manifest.blocked !== 'boolean' || !manifest.receiver ||
      !Array.isArray(manifest.items) || !Array.isArray(manifest.blockReasons) || !Array.isArray(manifest.dataClasses)) return false
  if (!manifest.blocked && (!/^sha256:[a-f0-9]{64}$/.test(manifest.outboundPreviewDigest ?? '') ||
      manifest.receiver.providerId !== request.providerId || manifest.receiver.model !== request.model ||
      !['local', 'remote'].includes(manifest.receiver.locality))) return false
  const images = manifest.items.filter(item => item.kind === 'image_attachment')
  const documents = manifest.items.filter(item => item.kind === 'document_attachment')
  return images.length === request.images.length && documents.length === request.documents.length &&
    images.every((item, index) => {
      const ref = request.images[index]
      return item.decision === 'included' && item.id === `message:image:${ref.id}` &&
        item.digest === `sha256:${ref.hash}` && item.bytes === ref.bytes && item.dataClass === 'S2'
    }) && documents.every((item, index) => {
      const ref = request.documents[index]
      return item.decision === 'included' && item.id === `message:document:${ref.id}` &&
        item.digest === `sha256:${ref.hash}` && item.bytes === ref.bytes && item.dataClass === ref.dataClass
    })
}

export function useOutboundContextPreview({ sessionId, receiverKey, providerId, model, text, images, documents }: OutboundPreviewInput) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<PreviewResult>()
  const flush = useRef<(() => void) | undefined>(undefined)
  // Only attachment metadata crosses this boundary. A fresh array with the
  // same ordered references is not a new draft. Keep an immutable snapshot
  // so a subsequent update cannot also change the in-flight comparison.
  const fileKey = useMemo(() => JSON.stringify([images, documents]), [images, documents])
  const files = useMemo(() => {
    const [images, documents] = JSON.parse(fileKey) as [ImageAttachmentView[], DocumentAttachmentView[]]
    return { images, documents }
  }, [fileKey])
  // Identity changes before effects run, even on A → B → A. A previous allow
  // must never apply to a new draft, receiver, session or retry.
  const request = useMemo(() => ({ sessionId, receiverKey, providerId, model, text, ...files, attempt }),
    [sessionId, receiverKey, providerId, model, text, files, attempt])
  const current = result?.request === request ? result : undefined

  useLayoutEffect(() => {
    const { sessionId, text, images, documents } = request
    if (!sessionId) return
    let cancelled = false
    let timeout: number | undefined
    const check = async (): Promise<void> => {
      flush.current = undefined
      timeout = window.setTimeout(() => {
        cancelled = true
        setResult({ request, error: 'outboundCheckTimeout' })
      }, 10_000)
      try {
        const manifest = await window.agentDesk.previewOutboundContext(sessionId, { text, images, documents })
        if (cancelled) return
        if (!matchesDraft(manifest, request)) {
          setResult({ request, error: 'outboundCheckFailed' })
          return
        }
        setResult({ request, manifest })
      } catch {
        // IPC errors may contain paths or a provider endpoint. Never expose those in a draft warning.
        if (!cancelled) setResult({ request, error: 'outboundCheckFailed' })
      } finally {
        window.clearTimeout(timeout)
      }
    }
    const timer = window.setTimeout(check, 180)
    // A user who submits before the debounce expires should not have to press
    // Enter twice. There is exactly one check, even if it is already in flight.
    flush.current = () => {
      window.clearTimeout(timer)
      void check()
    }
    return () => {
      cancelled = true
      flush.current = undefined
      window.clearTimeout(timer)
      window.clearTimeout(timeout)
    }
  }, [request])

  return {
    request,
    manifest: current?.manifest,
    error: current?.error,
    pending: Boolean(sessionId && !current),
    allowed: current?.manifest?.blocked === false,
    checkNow: () => flush.current?.(),
    retry: () => setAttempt(value => value + 1)
  }
}

type Preview = ReturnType<typeof useOutboundContextPreview>

export function OutboundContextWarning({ preview: { error, manifest, retry }, localPlan, hasDraft }: {
  preview: Preview
  localPlan?: boolean
  hasDraft?: boolean
}): React.JSX.Element | null {
  const t = useT()
  if (!manifest?.blocked && !error) return null
  // An idle local plan has no receiver by design. Keep the full warning for
  // any additional restriction and never change the actual send decision.
  const missingTarget = localPlan && !error && manifest?.blocked && manifest.receiver.locality === 'unknown' &&
    manifest.blockReasons.length === 1 && manifest.blockReasons[0] === 'Provider 接收方未知'
  if (missingTarget && !hasDraft) return null
  return <div className="composer-warning">
    {manifest?.blocked && (
      <div className="outbound-context-preview outbound-context-preview-blocked" role="alert" data-outbound-blocked="true">
        <span className="composer-block-reason"><b>{t('outboundBlockedLabel')}</b> {missingTarget
          ? t('outboundLocalPlanChooseModel') : manifest.blockReasons.join('；')}</span>
      </div>
    )}
    {error && <div className="composer-preview-error" role="alert">
      <span>{t(error)}</span>
      <EGButton variant="secondary" size="sm" onClick={retry}>{t('outboundRetry')}</EGButton>
    </div>}
  </div>
}

function ContextUsage({ meta, compressed }: { meta: SessionMeta; compressed?: boolean }): React.JSX.Element {
  const t = useT()
  const used = Math.max(0, Math.ceil(meta.contextTokens || 0))
  const max = meta.contextWindowTokens ?? 0
  const remaining = Math.max(0, max - used)
  const pct = max > 0 ? Math.floor(used * 100 / max) : undefined
  const pressure = meta.contextPressure
  const level = pressure === 'critical' ? 'crit' : pressure === 'warning' ? 'warn' : 'ok'
  const status = !pressure ? 'outboundEstimated' : pressure === 'critical' ? 'outboundCritical'
    : pressure === 'warning' ? 'outboundWarning' : 'outboundNormal'
  return <section className="composer-context-usage" data-context-pressure={pressure ?? 'unknown'}>
    <strong>{t('outboundSessionUsage')}</strong>
    {pct !== undefined ? <>
      <EGContextBar used={used} max={max} label={`${pct}%`} level={level} statusLabel={t(status)} />
      <span>{t('outboundUsage', {
        used: used.toLocaleString(), max: max.toLocaleString(), remaining: remaining.toLocaleString()
      })}</span>
    </> : <span>{used > 0 ? t('outboundUsageOnly', { used: used.toLocaleString() }) : t('outboundUsageUnknown')}</span>}
    <span>{t(compressed ? 'outboundCompressed' : 'outboundCompressionUnknown')}</span>
  </section>
}

function receiverOrigin(raw: string): string | undefined {
  try {
    const url = new URL(raw)
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : undefined
  } catch { return undefined }
}

function PreviewDetails({ manifest, request }: { manifest: OutboundContextManifest; request: OutboundPreviewInput }): React.JSX.Element {
  const t = useT()
  const { receiver, items } = manifest
  const locality = receiver.locality === 'local' ? 'outboundLocal' : receiver.locality === 'remote'
    ? 'outboundRemote' : 'outboundUnknownLocality'
  const eligible = items.filter(item => item.decision === 'included')
  const included = eligible.filter(item => item.promptCoverage !== 'omitted')
  const resources = included.filter(item => item.kind === 'project_resource' || item.kind === 'project_resource_metadata')
  const partial = resources.filter(item => item.promptCoverage === 'partial').length
  const metadata = resources.filter(item => item.promptCoverage === 'metadata').length
  const omitted = eligible.length - included.length
  const knownBytes = resources.length > 0 && resources.every(item =>
    Number.isSafeInteger(item.promptContentBytes) && (item.promptContentBytes ?? -1) >= 0)
  const coverage = [
    knownBytes && t('outboundResourceBytes', {
      n: resources.reduce((sum, item) => sum + (item.promptContentBytes ?? 0), 0).toLocaleString()
    }),
    partial > 0 && t('outboundResourcePartial', { n: partial }),
    metadata > 0 && t('outboundResourceMetadata', { n: metadata }),
    omitted > 0 && t('outboundResourceOmitted', { n: omitted })
  ].filter(Boolean)
  const excluded = items.filter(item => item.decision === 'excluded')
  const origin = receiverOrigin(receiver.endpointOrigin)
  const attachments = [
    ...request.images.map((item, index) => ({ ...item, name: t('outboundImageNumber', { n: index + 1 }) })),
    ...request.documents.map(item => ({ ...item, name: item.name.split(/[\\/]/).pop() }))
  ]
  const groups = new Map<string, number>()
  for (const item of included) {
    const key = `outboundItem_${item.kind}`
    groups.set(key, (groups.get(key) ?? 0) + 1)
  }
  return (
    <div
      className="outbound-context-preview"
      data-outbound-context-preview
      data-outbound-provider-id={receiver.providerId}
      data-outbound-locality={receiver.locality}
      data-outbound-blocked={manifest.blocked ? 'true' : 'false'}
      data-outbound-failover-allowed={manifest.failoverAllowed ? 'true' : 'false'}
      data-outbound-scope-completeness={manifest.scopeCompleteness}
    >
      <strong>{[receiver.providerName, receiver.model, t(locality)].filter(Boolean).join(' · ')}</strong>
      {origin && <span>{origin}</span>}
      <span>{[
        manifest.blocked && t('outboundBlockedLabel'),
        t('outboundIdentifiedItems', { n: included.length }),
        excluded.length > 0 && t('outboundExcludedItems', { n: excluded.length }),
        manifest.dataClasses.join(' / ')
      ].filter(Boolean).join(' · ')}</span>
      {groups.size > 0 && <span>{Array.from(groups, ([key, count]) =>
        `${t(key) === key ? t('outboundOther') : t(key)} × ${count}`).join(' · ')}</span>}
      {coverage.length > 0 && <span data-outbound-resource-coverage>{coverage.join(' · ')}</span>}
      {omitted > 0 && <span data-outbound-resource-policy>{t('outboundResourcePolicy')}</span>}
      {attachments.map(({ name, bytes, hash }, index) => <span key={index} data-outbound-attachment>
        {name} · {bytes.toLocaleString()} B · SHA-256 {hash.slice(0, 12)}…
      </span>)}
      {manifest.routingMayChangeReceiver && <span>
        {t(manifest.failoverAllowed ? 'outboundReceiverMayChange' : 'outboundFailoverRestricted')}
      </span>}
      {manifest.scopeCompleteness === 'partial' && <span>{t('outboundPartialScope')}</span>}
    </div>
  )
}

export function OutboundContextPreview({ preview, meta, compressed }: {
  preview: Preview
  meta: SessionMeta
  compressed?: boolean
}): React.JSX.Element {
  const t = useT()
  return (
    <div className="composer-context-popover">
      <ContextUsage meta={meta} compressed={compressed} />
      <section className="composer-context-receiver">
        <strong>{t('outboundDraftPreview')}</strong>
        {preview.manifest ? <PreviewDetails manifest={preview.manifest} request={preview.request} /> : <span>{t(preview.error ?? 'outboundChecking')}</span>}
      </section>
      <SessionSourceReview key={[meta.id, meta.goalId, meta.workItemId, meta.status, meta.model].join('/')} meta={meta} />
    </div>
  )
}
