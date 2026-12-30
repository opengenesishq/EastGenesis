import { FileCheck2, FileWarning } from 'lucide-react'
import type { FileTurnReceipt, DecisionProof, DecisionKind } from '../../../shared/file-turn-receipt'
import { argumentMoveNotice } from '../../../shared/argument-moves'
import { useStore } from '../store'
import { EGButton } from '../design-system'
import { DisclosureSummary } from './DisclosureSummary'
import './file-turn-receipt.css'

function assertionNotice(row: FileTurnReceipt['outputs'][number], zh: boolean): string | undefined {
  const item = row.assertionMismatch
  if (!item || Array.isArray(item) || row.readback !== 'same' || row.readbackRequired !== true || row.laterError ||
      !Number.isSafeInteger(row.bytes) || row.bytes < 1 || typeof row.fingerprint !== 'string' ||
      !/^[a-f0-9]{12}$/.test(row.fingerprint)) return
  const { assertion, outputSlot, fromParameter, expectedValueMatchesParameter: match } = item
  if (!Number.isInteger(assertion) || assertion < 1 || assertion > 16 || match === fromParameter ||
      [outputSlot, fromParameter, match === undefined ? 1 : match].some(n => !Number.isInteger(n) || n < 1 || n > 8)) return
  return zh ? '第 ' + assertion + ' 条验收断言与读回版本不符。第 ' + outputSlot +
    ' 个返回位置取自形参 ' + fromParameter + '。' +
    (match ? '本例中，期望值只与形参 ' + match + ' 的值相同。' : '') +
    '请核对参数顺序和分支条件。此处仅做静态核对，未执行断言。'
    : 'The read-back version conflicts with assertion ' + assertion + '. Output ' + outputSlot +
      ' comes from parameter ' + fromParameter + '. ' +
      (match ? 'Only parameter ' + match + ' matches the expected value in this case. ' : '') +
      'Check argument order and branch conditions. Static comparison only. The assertion was not run here.'
}

const decisions:Record<DecisionKind,[string,string]>={
  met:['满足要求','Meets requirements'],
  below_threshold:['数值未达标','Outside the limit'],
  incomplete:['前置事项未完成','Required step unfinished'],
  failed_check:['检查未通过','Failed check'],
  missing_data:['缺少关键数据','Missing data'],
  conflict:['记录存在冲突','Conflicting records'],
  unknown:['依据不足','Insufficient evidence']
}

function DecisionSources({proof,zh}:{proof:DecisionProof;zh:boolean}):React.JSX.Element|null {
  if(!Object.hasOwn(decisions,proof.finding)||!Object.hasOwn(decisions,proof.modelFinding)||
    !Array.isArray(proof.sources)||proof.sources.length<2||proof.sources.length>12||
    !proof.sources.every(s=>s && typeof s.name==='string'&&s.name.length<=256&&/^[a-f0-9]{12}$/.test(s.fingerprint)&&
      Array.isArray(s.lines)&&s.lines.length>0&&s.lines.length<=64&&s.lines.every(line=>Number.isSafeInteger(line)&&line>=1&&line<=4000)))return null
  const lang=zh?0:1
  const check=proof.check==='count'?(zh?'人数与门槛':'Count and threshold'):
    proof.check==='conflict'?(zh?'记录冲突':'Record conflict'):
    proof.check==='missing_data'?(zh?'缺失指标':'Missing measurement'):(zh?'原文与出处':'Quoted text and source')
  return <section className="receipt-decision" data-decision-proof={proof.finding}
    aria-label={zh?'成稿依据':'Decision sources'}>
    <p><b>{zh?'成稿判断':'Written finding'}</b> · {decisions[proof.finding][lang]}</p>
    {proof.finding!==proof.modelFinding&&<p className="receipt-amendment">
      {zh?'模型初判为“'+decisions[proof.modelFinding][lang]+'”。本机核对后调整，请复核。':
        'The model proposed “'+decisions[proof.modelFinding][lang]+'”. A local check changed the finding. Please verify it.'}
    </p>}
    <p>{zh?'本机核对':'Local check'} · {check}</p>
    <ul>{proof.sources.map((source,i)=><li key={i}>
      <bdi>{source.name}</bdi>
      <span>{zh?'第 '+source.lines.join('、')+' 行':'Lines '+source.lines.join(', ')}</span>
      <code>SHA-256 {source.fingerprint}…</code>
    </li>)}</ul>
    <p>{zh?'行号对应写入时的原件。展开上方写入操作可查看当时的正文。':
      'Line numbers refer to the source versions used at write time. Expand the write above for the saved text.'}</p>
  </section>
}

export function FileTurnReceiptView({receipt:r,sessionId}:{receipt:FileTurnReceipt;sessionId?:string}):React.JSX.Element | null {
  const zh = useStore(state=>state.settings.language==='zh')
  const canReview = useStore(s=>Boolean(sessionId && sessionId===s.activeId && !s.showNewSession && s.sessions[sessionId]?.meta.isolated))
  if (r.version!==1 || !Array.isArray(r.outputs) ||
      ![r.confirmed,r.failed,r.pending,r.reads].every(n=>Number.isSafeInteger(n)&&n>=0)) return null
  const sources=r.citedSources
  const incomplete=sources && sources.complete<sources.total
  const changed=r.outputs.some(row=>row.readback==='different')
  const unread=r.outputs.some(row=>row.readbackRequired && !row.readback)
  const review=r.codeReview
  const progress=review && Number.isSafeInteger(review.total) && review.total>=2 && review.total<=8 &&
    Number.isSafeInteger(review.verified) && review.verified>=0 && review.verified<=review.total &&
    review.verified<=r.confirmed && review.verified<=r.outputs.filter(row=>row.readbackRequired && row.readback==='same').length
      ? review : undefined
  const partial=progress && progress.verified<progress.total
  const sameSelection=r.outputs.some(row=>row.unchangedSelection===true)
  const argumentNotes=r.outputs.slice(0,32).map(row=>Array.isArray(row.argumentMoves)
    ? argumentMoveNotice(row.argumentMoves,zh) : undefined)
  const mismatches=r.outputs.slice(0,32).map((row,i)=>progress && progress.verified>0 && i<r.confirmed
    ? assertionNotice(row,zh) : undefined)
  const conflict=mismatches.some(Boolean)
  const adjusted=r.outputs.some(row=>row.decision && row.decision.finding!==row.decision.modelFinding)
  const caution=Boolean(adjusted || conflict || unread || incomplete || changed || partial || sameSelection || r.pending || r.failed ||
    r.outputs.some(row=>row.laterError))
  const title=r.confirmed
    ? zh?'已确认 '+r.confirmed+' 次文件写入':r.confirmed+' confirmed file '+(r.confirmed===1?'write':'writes')
    : r.reads && !r.failed && !r.pending ? (zh?'只读记录 · 读取 '+r.reads+' 次':'Read only · '+r.reads+' reads')
    : zh?'本轮没有已确认的文件写入':'No confirmed file writes this turn'
  const flag=r.pending ? (zh?'结果待核对，请勿重复执行':'Unconfirmed action. Check before retrying.')
    : changed ? (zh?'重读内容有变化':'Reread differs')
    : unread ? (zh?'尚未完整读回':'Readback incomplete')
    : partial ? (zh?'部分文件未核实':'Some files unverified')
    : conflict ? (zh?'与验收断言不符':'Assertion mismatch')
    : sameSelection ? (zh?'请复核返回逻辑':'Review return logic')
    : incomplete ? (zh?'来源未读完':'Sources incomplete')
    : adjusted ? (zh?'判断有调整，请复核':'Finding changed. Review it')
    : caution ? (zh?'请核对交付':'Review output') : ''
  const Icon=caution ? FileWarning : FileCheck2
  return <details className="file-turn-receipt" data-file-receipt={caution?'review':'record'}>
    <DisclosureSummary>
      <Icon size={15} aria-hidden="true" />
      <span>{title}</span>
      {progress && <span data-review-progress={progress.verified+'/'+progress.total}>
        {zh?'读回一致 ':'Matched readbacks '}{progress.verified}/{progress.total}
      </span>}
      {flag && <strong>{flag}</strong>}
      {!flag && argumentNotes.some(Boolean) && <span>{zh?'· 查看参数来源变化':'· View argument changes'}</span>}
      {!flag && r.outputs.some(row=>row.decision) && <span>{zh?'· 查看判断依据':'· View decision sources'}</span>}
    </DisclosureSummary>
    <div className="file-turn-body">
      <p>{zh?'文本读取 '+r.reads+' 次':'Text reads '+r.reads}
        {sources && <span> · {zh?'完整来源 ':'Full sources '}{sources.complete}/{sources.total}</span>}
        {r.failed>0 && <span> · {zh?'未成功 ':'Unsuccessful '}{r.failed}</span>}
        {r.pending>0 && <span> · {zh?'待核对 ':'Unconfirmed '}{r.pending}</span>}
      </p>
      {r.outputs.length>0 && <ol>
        {r.outputs.slice(0,32).map((row,i)=><li key={i}>
          <bdi>{row.name}</bdi>
          <span>{row.bytes.toLocaleString(zh?'zh-CN':'en-US')} B</span>
          <code>SHA-256 {row.fingerprint}…</code>
          {row.readback && <span data-readback={row.readback}>{row.readback==='same'
            ? (zh?'写后重读一致':'Read back and matched')
            : (zh?'重读内容有变化':'Reread differs')}</span>}
          {row.readbackRequired && !row.readback && <strong>{zh?'未完成重读':'Readback missing'}</strong>}
          {mismatches[i] && <p data-assertion-mismatch>
            {zh?'第 '+(i+1)+' 次写入 · ':'Write '+(i+1)+' · '}{mismatches[i]}
          </p>}
          {argumentNotes[i] && <p data-argument-changes>
            {zh?'第 '+(i+1)+' 次写入 · ':'Write '+(i+1)+' · '}{argumentNotes[i]}
          </p>}
          {row.unchangedSelection===true && <strong>{zh?'静态检查未发现返回选择有变化，请复核。':
            'Static analysis found no change in the returned value selection. Please review.'}</strong>}
          {row.laterError && <strong>{zh?'写入后有异常':'Error after write'}</strong>}
          {row.decision && <DecisionSources proof={row.decision} zh={zh} />}
        </li>)}
      </ol>}
      {r.outputs.length<r.confirmed && <p>{zh?'仅列前 32 次写入。':'Showing the first 32 writes.'}</p>}
      {progress && <p>{zh?'读回仅核对文件内容与写入结果是否一致。文件工具本轮未运行项目测试。单独运行的结果请查看项目测试记录。':
        'Readbacks compare saved contents with the writes. No project tests ran as part of these file operations. See the project test history for separate runs.'}</p>}
      <p>{zh?'仅记录本轮工具操作。文件现状、内容准确性和正式验收需另行核对。':
        'Historical tool actions only. Check current files, accuracy and acceptance separately.'}</p>
      {canReview && r.confirmed>0 && <EGButton variant="ghost" size="sm" type="button" data-review-current-diff
        onClick={()=>{
          const state = useStore.getState()
          if (sessionId && sessionId===state.activeId && !state.showNewSession) void state.openDiffPanel()
        }}>{zh?'查看当前差异与测试':'Review current changes and tests'}</EGButton>}
    </div>
  </details>
}
