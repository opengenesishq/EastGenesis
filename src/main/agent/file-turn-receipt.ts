import { basename, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import type { EffectStatus, EffectTarget } from '../../shared/effect-types'
import type { AssertionMismatch, CodeEditReceipt, FileTurnReceipt, DecisionProof } from '../../shared/file-turn-receipt'
import { redactSensitiveText } from '../security/secret-redaction'
import { checkedArgumentMoves } from '../../shared/argument-moves'

type Row = FileTurnReceipt['outputs'][number]
type Write = { row: Row; sha256: string }
type Settlement = { ok: boolean; effectStatus?: EffectStatus; returnLine?: number; unchangedSelection?: boolean;
  argumentMoves?: CodeEditReceipt['argumentMoves'] }
const writers = new Set(['write_file','edit_file','search_replace',
  'create_document','create_spreadsheet','create_presentation','create_pdf'])

function receiptName(file: string): string {
  const name = basename(file.replaceAll('\\', '/')).replace(/[\p{Cc}\p{Cf}]/gu, '')
  return Array.from(redactSensitiveText(name)).slice(0, 128).join('') || '…'
}

/** Constructed once per live user turn. A model message cannot populate this
 * projection. A confirmation describes a past write, never current file state. */
export class FileTurnEvidence {
  private readonly reviews = new Map<string, string>()
  constructor(review?:{cwd:string;path:string;others?:string[]}) {
    if (review) {
      for (const file of [review.path, ...review.others ?? []]) {
        this.reviews.set(resolve(review.cwd,file),file)
      }
    }
  }

  nextUnwritten(): string | undefined {
    for (const [key,file] of this.reviews) if (!this.latest.has(key)) return file
  }

  pendingReview():string|undefined {
    if(this.pending)return
    for (const [key,file] of this.reviews) {
      const written=this.latest.get(key)
      if(written && !written.row.readback)return file
    }
  }

  private reads = 0
  private confirmed = 0
  private failed = 0
  private pending = 0
  private lastWriteFailed = false
  private readonly outputs: Row[] = []
  private readonly latest = new Map<string, Write>()

  // The output may have been edited manually after the confirmed write.
  // Never pass replacement bytes to the model as though they were its output.
  acceptsReview(file:string,digest:string):boolean {
    if(!this.reviews.has(resolve(file)))return true
    const written=this.latest.get(resolve(file))
    if(!written || written.sha256===digest)return true
    this.read(file,digest,true)
    return false
  }

  read(file:string, digest:string, complete:boolean):Row['readback'] {
    this.reads++
    const write = this.latest.get(resolve(file))
    if (write && complete && /^[0-9a-f]{64}$/.test(digest)) {
      write.row.readback = write.sha256===digest ? 'same' : 'different'
      if (write.row.readback === 'different') delete write.row.assertionMismatch
      return write.row.readback
    }
  }

  /** Only the host's static review of the just-matched read may attach
   * positions. Never parse these facts back out of tool output. */
  recordMismatch(file: string, digest: string, mismatch: AssertionMismatch): void {
    if (!mismatch || typeof mismatch !== 'object' || Array.isArray(mismatch)) return
    const write = this.latest.get(resolve(file))
    if (!write || write.sha256 !== digest || write.row.readback !== 'same' || !write.row.readbackRequired ||
        write.row.laterError || write.row.assertionMismatch) return
    const { assertion, outputSlot, fromParameter, expectedValueMatchesParameter: match } = mismatch
    if (!Number.isInteger(assertion) || assertion < 1 || assertion > 16 || match === fromParameter ||
        [outputSlot, fromParameter, match === undefined ? 1 : match].some(n => !Number.isInteger(n) || n < 1 || n > 8)) return
    write.row.assertionMismatch = { assertion, outputSlot, fromParameter,
      ...(match ? { expectedValueMatchesParameter: match } : {}) }
  }

  settle(tool:string, preview:boolean, target:EffectTarget|undefined, result:Settlement,
    decision?:{proof:DecisionProof;text:string}): CodeEditReceipt | undefined {
    if (!writers.has(tool) || (tool==='search_replace' && preview)) return
    this.lastWriteFailed = !result.ok
    if (result.effectStatus==='waiting_reconciliation') {
      this.pending++
      return
    }
    if (result.effectStatus!=='confirmed' || !target ||
        (target.kind!=='file_content' && target.kind!=='office_artifact') ||
        (target.kind==='file_content' && target.expectedState==='absent')) {
      if (result.ok) this.pending++
      else this.failed++
      return
    }
    const sha256=target.expectedSha256?.replace(/^sha256:/,'')
    const bytes=target.expectedBytes
    if (!sha256 || !/^[0-9a-f]{64}$/.test(sha256) || bytes===undefined ||
        !Number.isSafeInteger(bytes) || bytes<0) {
      this.pending++
      return
    }
    this.confirmed++
    const key=resolve(target.rootPath,target.relativePath)
    const previous = this.latest.get(key)
    if (previous) delete previous.row.assertionMismatch
    this.latest.delete(key)
    if (this.outputs.length>=32) return
    const row: Row = {
      name: receiptName(target.relativePath),
      fingerprint: sha256.slice(0,12), bytes,
      ...(this.reviews.has(key) ? {readbackRequired:true as const}:{}),
      ...(tool === 'search_replace' && result.unchangedSelection ? { unchangedSelection: true as const } : {}),
      ...(!result.ok?{laterError:true as const}:{})
    }
    if (decision && result.ok && tool==='write_file' && target.kind==='file_content' &&
        createHash('sha256').update(decision.text,'utf8').digest('hex')===sha256) {
      row.decision=structuredClone(decision.proof)
    }
    this.outputs.push(row)
    this.latest.set(key,{row,sha256})
    const source = this.reviews.get(key)
    const line = result.returnLine
    if (source && this.reviews.size >= 2 && this.reviews.size <= 8 && tool === 'search_replace' &&
        result.ok && target.kind === 'file_content' && line !== undefined && Number.isSafeInteger(line) && line >= 1 && line <= bytes) {
      const moves = checkedArgumentMoves(result.argumentMoves)
      if (moves) row.argumentMoves = moves
      return { source: redactSensitiveText(source), line, bytes, fingerprint: row.fingerprint,
        ...(moves ? { argumentMoves: structuredClone(moves) } : {}),
        ...(row.unchangedSelection ? { unchangedSelection: true } : {}) }
    }
  }

  /** Do not present a model's completion text in place of a failed operation.
   * A later confirmed write clears the last failure; uncertain effects never do. */
  problem(): 'uncertain' | 'different' | 'failed' | 'partial' | 'unread' | 'missing' | undefined {
    if (this.pending) return 'uncertain'
    for (const {row} of this.latest.values()) if (row.readback==='different') return 'different'
    if (this.lastWriteFailed) return this.confirmed ? 'partial' : 'failed'
    if (this.pendingReview())return 'unread'
    if (this.nextUnwritten())return 'missing'
  }

  // A confirmed write, a complete readback and a passing test are different
  // facts. Only project the first two. Keep the absolute keys local.
  codeReviewProgress(): { verified: number; total: number; next?: { position: number; name: string } } | undefined {
    const total = this.reviews.size
    if (total < 2 || total > 8) return
    let verified = 0, position = 0
    let next: { position: number; name: string } | undefined
    for (const [key, file] of this.reviews) {
      position++
      if (this.latest.get(key)?.row.readback === 'same') verified++
      else next ??= { position, name: receiptName(file) }
    }
    return { verified, total, next }
  }

  receipt(sources?:{complete:number;total:number}):FileTurnReceipt|undefined {
    if (!this.reads && !this.confirmed && !this.pending && !this.failed && !sources) return
    const review = this.codeReviewProgress()
    return {
      version:1, reads:this.reads, confirmed:this.confirmed, failed:this.failed,
      pending:this.pending, outputs:structuredClone(this.outputs),
      ...(review ? {codeReview: { verified: review.verified, total: review.total }} : {}),
      ...(sources?{citedSources:{...sources}}:{})
    }
  }
}
