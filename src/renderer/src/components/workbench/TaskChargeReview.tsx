import { useEffect, useId, useRef, useState } from 'react'
import { reviewedAmount, type ChargeReviewResult, type TaskChargeList, type TaskChargeRow } from '../../../../shared/task-charge-types'
import type { TaskBudgetView } from '../../../../shared/task-budget-types'
import { EGButton, EGCheck, EGInput } from '../../design-system'
import { DisclosureSummary } from '../DisclosureSummary'

const labels: Record<ChargeReviewResult, [string, string]> = {
  recorded: ['已按人工核对结果入账。没有付款或重发。', 'Recorded from your review. No payment or resend.'],
  dismissed: ['已取消，账本未变。', 'Cancelled. No change to the ledger.'],
  busy: ['请先结束本轮操作或其他核对。', 'Finish the current turn or review first.'],
  stale: ['请求状态已变，请刷新后核对。', 'This request changed. Refresh before reviewing.'],
  duplicate: ['此账单行已入账，请核对凭据。', 'This statement line is already recorded. Check the reference.'],
  invalid: ['请核对金额与账单行号。', 'Check the amount and statement line reference.'],
  unavailable: ['无法核对。请刷新账本，核实结果后再操作。', 'Review unavailable. Refresh the ledger to check the result first.']
}

const validRef = (s: string) => /^[A-Z0-9][A-Z0-9._-]{3,63}$/.test(s) &&
  !/^(?:SK-|BEARER|TOKEN|PASSWORD|SECRET|AKIA)/.test(s)
const normalized = (s: string) => s.normalize('NFKC').trim().toUpperCase()
const usd = (value: number) => '$' + value.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:9})
const referenceHash = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode('EastGenesis statement line v1\n' + s)))).map(n => n.toString(16).padStart(2, '0')).join('')

export function TaskChargeReview({ view, zh, refresh }: {
  view: TaskBudgetView
  zh: boolean
  refresh: () => void
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<TaskChargeList>()
  const [selected, setSelected] = useState<TaskChargeRow>()
  const [status, setStatus] = useState<ChargeReviewResult>()
  const [busy, setBusy] = useState(false)
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [checked, setChecked] = useState(false)
  const active = useRef(false)
  const request = useRef(0)
  const field = useRef<HTMLInputElement>(null)
  const hint = useId()
  useEffect(() => { active.current = true; return () => { active.current = false; ++request.current } }, [])
  useEffect(() => { if (selected) field.current?.focus() }, [selected])
  if (!view.goal || !view.workItemId || typeof window.agentDesk.listTaskCharges !== 'function') return null
  const reset = (row?: TaskChargeRow) => {
    setSelected(row)
    setAmount('')
    setReference('')
    setChecked(false)
  }
  const load = async (notice?: ChargeReviewResult) => {
    const serial = ++request.current
    setBusy(true)
    setStatus(notice)
    try {
      const data = await window.agentDesk.listTaskCharges(view.sessionId)
      if (!active.current || request.current !== serial) return
      if (data.sessionId !== view.sessionId || data.goalId !== view.goal?.id || data.workItemId !== view.workItemId) {
        throw Error('Changed task')
      }
      setList(data)
      if (selected && !data.rows.some(r => !r.receipt && r.token === selected.token)) reset()
    } catch {
      if (active.current && request.current === serial) { setList(undefined); reset(); setStatus('unavailable') }
    } finally {
      if (active.current && request.current === serial) setBusy(false)
    }
  }
  const ref = normalized(reference)
  const valid = reviewedAmount(amount) !== undefined && validRef(ref)
  const review = async () => {
    if (!selected || !valid || !checked || busy || !open) return
    const serial = ++request.current
    setBusy(true)
    setStatus(undefined)
    setChecked(false)
    let result: ChargeReviewResult = 'unavailable'
    try {
      const hash = await referenceHash(ref)
      if (!active.current || serial !== request.current) return
      result = await window.agentDesk.confirmTaskCharge(view.sessionId, {token:selected.token,amount,referenceHash:hash})
    } catch { /* Never retry an unobserved decision. */ }
    if (!active.current || serial !== request.current) return
    if (result === 'recorded' || result === 'stale' || result === 'unavailable') reset()
    refresh()
    await load(result)
  }
  return <details className="task-charge-review" onToggle={event => {
    const shown = event.currentTarget.open
    if (shown === open) return
    setOpen(shown)
    if (shown) void load()
    else { ++request.current; reset(); setList(undefined); setBusy(false); setStatus(undefined) }
  }}>
    <DisclosureSummary>{zh ? '逐笔核对本任务费用' : 'Review charges for this task'}</DisclosureSummary>
    {open && <>
      <p>{zh ? '仅列本会话可归属的待核对费用及最近五笔人工记录。其他任务请回原会话核查。' :
        'Shows unresolved charges for this session and its last five manual entries. Review other tasks in their sessions.'}</p>
      <EGButton variant="text" size="sm" disabled={busy} onClick={() => void load()}>{zh ? '刷新明细' : 'Refresh charges'}</EGButton>
      {status && <p role={status === 'recorded' || status === 'dismissed' ? 'status' : 'alert'}>{labels[status][zh ? 0 : 1]}</p>}
      {!list && busy && <p role="status">{zh ? '正在核对…' : 'Checking…'}</p>}
      {list && <p>{zh ? '待核对 ' + list.pending + ' 笔，人工入账 ' + list.reviewed + ' 笔。' :
        list.pending + ' pending, ' + list.reviewed + ' manually recorded.'}
        {list.pending > 20 && (zh ? '先列最早 20 笔。' : ' Showing the first 20 pending items.')}</p>}
      {list?.rows.map(row => <div className="task-charge-row" key={row.token}>
        <strong>{row.kind === 'model' ? (zh ? '模型' : 'Model') : (zh ? '媒体' : 'Media')} · {row.requestCode}</strong>
        <small>{row.model || (zh ? '服务' : 'Provider')} · {row.providerCode}</small>
        <small><time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleString(zh ? 'zh-CN' : 'en-US',
          { hourCycle:'h23', year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,timeZoneName:'short' })}</time></small>
        {row.estimate !== undefined && <span>{zh ? '预估 ' : 'Estimate '}{usd(row.estimate)}</span>}
        {row.observed !== undefined && <span>{zh ? '已观察 ' : 'Observed '}{usd(row.observed)}</span>}
        {row.receipt ? <p>{zh ? '人工核对 ' : 'Manually reviewed '}{usd(row.receipt.usd)} · {row.receipt.referenceTag}</p> :
          selected?.token !== row.token ?
          <EGButton size="sm" disabled={busy || !!selected} onClick={() => {reset(row);setStatus(undefined)}}>
            {zh ? '核对这笔' : 'Review charge'}
          </EGButton> :
          <div className="task-charge-form" role="group" aria-label={zh ? '账单核对' : 'Review statement'} aria-busy={busy}>
            <label>{zh ? '账单实收金额（美元）' : 'Billed amount (USD)'}
              <EGInput required inputMode="decimal" autoComplete="off" disabled={busy} value={amount} ref={field}
                aria-describedby={hint} maxLength={17} error={!!amount && reviewedAmount(amount)===undefined}
                onChange={e=>{setAmount(e.target.value);setChecked(false)}} />
            </label>
            <label>{zh ? '脱敏账单号和行号' : 'Redacted bill and line ID'}
              <EGInput required autoComplete="off" spellCheck={false} disabled={busy} value={reference} maxLength={64}
                aria-describedby={hint} error={!!reference && !validRef(ref)} placeholder="INV-001-L03"
                onChange={e=>{setReference(e.target.value);setChecked(false)}} />
            </label>
            <p id={hint}>{zh ? '金额最多 9 位小数。编号限 4 至 64 位字母、数字、点、横线或下划线。仅存编号摘要。不要填密钥或个人信息。' :
              'Use up to 9 decimal places and a unique 4–64 character ID with letters, digits, dots, hyphens or underscores. Only its hash is kept. Never enter secrets or personal data.'}</p>
            <EGCheck checked={checked} disabled={!valid || busy} onChange={e=>setChecked(e.target.checked)}
              label={zh ? '我已核对本次请求的最终账单。' : 'I checked the final bill for this request.'}/>
            <p>{zh ? '只更新本机账目，可能恢复可用额度。系统不会向服务商验证金额、付款或重发。' :
              'Updates the local ledger and may restore available budget. No provider verification, payment or resend.'}</p>
            <div className="task-charge-actions">
              <EGButton size="sm" disabled={busy} onClick={()=>reset()}>{zh ? '取消' : 'Cancel'}</EGButton>
              <EGButton size="sm" variant="primary" disabled={busy || !valid || !checked} onClick={()=>void review()}>
                {zh ? '核对并确认…' : 'Review and confirm…'}
              </EGButton>
            </div>
          </div>}
      </div>)}
    </>}
  </details>
}
