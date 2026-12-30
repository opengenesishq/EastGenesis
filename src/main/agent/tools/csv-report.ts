import { basename } from 'node:path'
import type { CsvReportBinding, EffectRecord, EffectTarget, OfficeSourceSnapshot } from '../../../shared/effect-types'
import { inspectDocumentPackage } from '../../office-revision/document'
import { readOfficePackage } from '../../office-revision/package'
import { inspectPresentationPackage } from '../../office-revision/presentation'
import { stableValueDigest } from '../../task/tool-idempotency'
import { CSV_SUMMARY_SCHEMA, type CsvSummarySheet } from './csv-summary'
import type { OfficeDocumentSpec, OfficePresentationSpec } from './office-artifact'

const marker = '{{csv_summary}}'
const fields = CSV_SUMMARY_SCHEMA.properties

export const CSV_REPORT_SCHEMA = {
  type: 'object', additionalProperties: false,
  description: '先读取 source_refs 中唯一的 CSV。将一个 paragraphs 元素或一页 slides.body 完整写为 {{csv_summary}}。程序插入来源、口径及分组金额，其他正文不重复手填这些数值。',
  properties: {
    sheet: { type: 'string', description: '本轮报表名。同一组 Word 和 PPT 使用同一个名称及相同规则。' },
    group_by: fields.group_by, sum: fields.sum, filter_column: fields.filter_column,
    filter_value: fields.filter_value, total_label: fields.total_label
  },
  required: CSV_SUMMARY_SCHEMA.required
}

// The source has already passed summaryFromSnapshot. Only the explicitly selected
// groups and a local filename are projected into the output. Never persist raw rows.
export function insertCsvReport(
  spec: OfficeDocumentSpec | OfficePresentationSpec,
  source: OfficeSourceSnapshot,
  config: unknown,
  summary: CsvSummarySheet
): CsvReportBinding {
  const raw = config as Record<string, string>
  if (raw.headers !== undefined) throw Error('文档和幻灯片按原列名标注统计口径，请省略 headers。')
  const fields = spec.artifactKind === 'document' ? spec.paragraphs : spec.slides.map(slide => slide.body)
  const additional = spec.artifactKind === 'document' ? spec.headings : spec.slides.flatMap(slide => [slide.title, ...slide.bullets])
  const slot = fields.indexOf(marker)
  if (slot === -1 || fields.some((line, i) => i !== slot && line.includes(marker)) ||
      additional.some(line => line.includes(marker))) {
    throw Error('需要且仅允许一段正文或一页幻灯片正文单独写入 {{csv_summary}}。')
  }
  const name = basename(source.path)
  const quote = (text: string) => /[「」]/u.test(text) ? JSON.stringify(text) : '「' + text + '」'
  const filter = raw.filter_column === undefined ? '全部记录' :
    quote(raw.filter_column.trim()) + '为' + quote(raw.filter_value.trim()) + '的记录'
  const values = summary.rows.slice(1).map(([label, value]) => quote(String(label)) + ' ' + value).join('，')
  const report = values + '。数据取自 ' + name + '，按' + quote(raw.group_by.trim()) + '汇总' +
    filter + '的' + quote(raw.sum.trim()) + '。'
  if (report.length > 20_000 || /[\p{Cc}\p{Cf}]/u.test(report) || report.includes(marker)) {
    throw Error('CSV 汇总过长或包含不可显示的字符，请调整筛选条件或改用工作簿。')
  }
  let index = slot
  if (spec.artifactKind === 'document') {
    spec.paragraphs[slot] = report
    index = spec.headings.length === spec.paragraphs.length ? 2 * slot + 2 : spec.headings.length + slot + 1
  } else spec.slides[slot].body = report
  return {
    version: 1, index,
    groupDigest: stableValueDigest(summary.name),
    summaryDigest: stableValueDigest({ source, config, summary }),
    textDigest: stableValueDigest(report)
  }
}

/** Read native editable content in document or relationship order. A matching
 * number in metadata, a different page, or a screenshot does not count. */
export function verifyCsvReportBlock(kind: string, bytes: Buffer, binding: CsvReportBinding): void {
  const parts = readOfficePackage(bytes)
  if (kind === 'document') {
    const paragraph = inspectDocumentPackage(parts).paragraphs[binding.index]
    if (paragraph?.editable && stableValueDigest(paragraph.text) === binding.textDigest) return
  } else if (kind === 'presentation') {
    const { slides, texts } = inspectPresentationPackage(parts)
    const page = slides[binding.index]
    if (page && texts.filter(text => text.slideId === page.id && text.editable &&
        stableValueDigest(text.text) === binding.textDigest).length === 1) return
  }
  throw Error('重开文件后未在指定位置读回可编辑的 CSV 汇总。')
}

/** Called inside the session queue before reserving the target and again at dispatch.
 * Include in-flight effects, so concurrent writers cannot both win a conflicting first write. */
export function assertRunCsvReport(target: EffectTarget, effects: readonly EffectRecord[] = []): void {
  if (target.kind !== 'office_artifact' || !target.csvReport) return
  for (const effect of effects) {
    if (effect.status === 'abandoned' || effect.status === 'failed' || effect.status === 'compensated') continue
    const other = effect.target
    if (other.kind !== 'office_artifact' || other.csvReport?.groupDigest !== target.csvReport.groupDigest) continue
    if (other.csvReport.summaryDigest !== target.csvReport.summaryDigest ||
        other.csvReport.textDigest !== target.csvReport.textDigest) {
      throw Error('同名报表的 CSV 来源、汇总口径或结果不同，请先核对本轮已生成或审批中的版本。')
    }
    if (effects.some(candidate => candidate.target.kind === 'office_artifact_revision' &&
        candidate.target.baseArtifactId === 'artifact:office:' + effect.id &&
        ['prepared', 'executing', 'waiting_reconciliation', 'confirmed'].includes(candidate.status))) {
      throw Error('同名报表已进入修订，原来的汇总核验不能沿用于新版本，请重新核对。')
    }
  }
}
