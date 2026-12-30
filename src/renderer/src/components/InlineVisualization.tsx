import { EGButton, EGSelect, EGTextarea } from '../design-system'
import { useMemo, useState } from 'react'
import { evaluateVisualization, parseInlineVisualization, type InlineVisualization as Spec } from '../../../shared/inline-visualization'
import { useStore } from '../store'
import { appendComposerDraft } from '../store/composer-draft-inbox'
import { DisclosureSummary } from './DisclosureSummary'
import './inline-visualization.css'

const COLORS = ['#4e80e8', '#d37742', '#35917e', '#a36ac2', '#c65c7b', '#68863d', '#708398', '#9d794c']
const format = (value: number): string => new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 }).format(value)

// The shared parser reports Chinese messages. Translate only its known
// diagnostics, keeping model-provided labels, expressions and source verbatim.
const errors = new Map([
  ['公式长度须为 1–1000 字符。', 'An expression must contain 1–1,000 characters.'],
  ['公式只支持数值、变量和有限数学运算。', 'Use only numbers, variables and supported math operations.'],
  ['公式嵌套过深。', 'The expression has too many nested operations.'],
  ['公式括号不匹配。', 'The parentheses in the expression do not match.'],
  ['函数参数格式无效。', 'A function argument has an invalid format.'],
  ['函数参数数量无效。', 'A function has the wrong number of arguments.'],
  ['公式缺少数值。', 'A value is missing from the expression.'],
  ['公式含有无法识别的内容。', 'Part of the expression is unrecognized.'],
  ['当前参数无法得到有限结果，请调整参数。', 'Adjust the parameters to produce a finite result.'],
  ['可视化规格必须是对象。', 'The visualization specification must be a JSON object.'],
  ['可视化文字格式无效。', 'The visualization contains invalid text.'],
  ['可视化数值超出范围。', 'A visualization value is out of range.'],
  ['可视化规格超过 128 KB。', 'The visualization specification exceeds 128 KB.'],
  ['不支持此可视化版本或类型。', 'This visualization version or type is unsupported.'],
  ['参数名称无效或已保留。', 'A parameter name is invalid or reserved.'],
  ['参数范围无效。', 'A parameter range is invalid.'],
  ['参数名称重复。', 'Parameter names must be unique.'],
  ['曲线范围或采样数量无效。', 'The series range or sample count is invalid.'],
  ['曲线缺少数据。', 'A series is missing data.'],
  ['地图坐标超出范围。', 'Map coordinates are out of range.'],
  ['可视化缺少内容。', 'The visualization is missing required data.'],
  ['不支持此图表类型。', 'This chart type is unsupported.'],
  ['目标任务已删除，请重新选择。', 'That task was deleted. Choose another task.']
])
function diagnostic(error: unknown, zh: boolean): string {
  const message = error instanceof Error ? error.message : String(error)
  if (error instanceof SyntaxError && zh) {
    const location = /line (\d+) column (\d+)/i.exec(message)
    return location ? `JSON 格式无效，请检查第 ${location[1]} 行第 ${location[2]} 列。` : '可视化规格必须是有效的 JSON。'
  }
  if (zh) return message
  return errors.get(message) ?? message.replace(/^不支持函数：/, 'Unsupported function ').replace(/^未知变量：/, 'Unknown variable ')
    .replace(/^可视化列表最多允许 (\d+) 项。$/, 'A visualization list can contain at most $1 items.')
}

export default function InlineVisualization({ source, sessionId, messageId }: { source: string; sessionId?: string; messageId?: string }): React.JSX.Element {
  const zh = useStore(state => state.settings.language === 'zh')
  const parsed = useMemo(() => {
    try { return { spec: parseInlineVisualization(source) } } catch (error) { return { error } }
  }, [source])
  if (!parsed.spec) return <details className="inline-viz-invalid">
    <DisclosureSummary>{zh ? '可视化规格尚不完整' : 'Invalid visualization specification'}</DisclosureSummary>
    <p role="status">{diagnostic(parsed.error, zh)}</p><pre>{source}</pre>
  </details>
  return <Visualization key={source} spec={parsed.spec} source={source} sessionId={sessionId} messageId={messageId} zh={zh} />
}
function Visualization({ spec, source, sessionId, messageId, zh }: { spec: Spec; source: string; sessionId?: string; messageId?: string; zh: boolean }): React.JSX.Element {
  const defaults = () => Object.fromEntries(spec.variables.map(v => [v.id, v.value]))
  const [variables, setVariables] = useState(defaults)
  const [hidden, setHidden] = useState<string[]>([])
  const [revision, setRevision] = useState('')
  const [status, setStatus] = useState<'staged' | { error: unknown }>()
  const [selectedMarker, setSelectedMarker] = useState<number | null>(null)
  const result = useMemo(() => {
    try { return { data: evaluateVisualization(spec, variables) } } catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
  }, [spec, variables])
  const stage = (): void => {
    if (!sessionId || !revision.trim()) return
    try {
      const text = [
        zh ? `请修改当前任务中的可视化「${spec.title}」${messageId ? `（消息 ${messageId}）` : ''}。`
          : `Update the visualization “${spec.title}”${messageId ? ` (message ${messageId})` : ''} in this task.`,
        zh ? `要求：${revision.trim()}` : revision.trim(),
        zh ? `当前参数：${JSON.stringify(variables)}` : `Current parameters\n${JSON.stringify(variables)}`,
        zh ? '原规格：' : 'Original specification',
        '```caogen-viz', source, '```',
        zh ? '请返回完整的新版 caogen-viz 规格。' : 'Return the complete updated caogen-viz specification.'
      ].join('\n')
      appendComposerDraft(sessionId, { payload: { text } })
      setRevision(''); setStatus('staged')
    } catch (error) { setStatus({ error }) }
  }
  const locationLabel = zh ? '选择地点' : 'Choose a location'
  const coordinates = ({ label, lat, lon }: Spec['markers'][number]) => zh
    ? `${label} · 纬度 ${lat}，经度 ${lon}` : `${label} · Latitude ${lat}, Longitude ${lon}`
  return <section className="inline-viz" aria-label={spec.title} data-inline-viz={spec.kind}>
    <header><strong>{spec.title}</strong>{spec.variables.length > 0 && <EGButton variant="secondary" size="sm" type="button" onClick={() => { setVariables(defaults()); setHidden([]) }}>{zh ? '重置参数' : 'Reset parameters'}</EGButton>}</header>
    {spec.description && <p>{spec.description}</p>}
    {spec.variables.length > 0 && <div className="inline-viz-controls">{spec.variables.map(variable => <label key={variable.id}>
      <span>{variable.label}<output>{format(variables[variable.id])}</output></span>
      {/* Keep native slider step, thumb and keyboard behavior. */}
      <input type="range" aria-label={variable.label} min={variable.min} max={variable.max} step={variable.step} value={variables[variable.id]}
        onChange={event => setVariables(current => ({ ...current, [variable.id]: Number(event.target.value) }))} />
      <small>{format(variable.min)} — {format(variable.max)}</small>
    </label>)}</div>}
    {result.error && <p role="status">{diagnostic(result.error, zh)}</p>}
    {result.data && <>
      {result.data.metrics.length > 0 && <dl className="inline-viz-metrics">{result.data.metrics.map((metric, index) => <div key={index}><dt>{metric.label}</dt><dd>{format(metric.value)} {metric.unit}</dd></div>)}</dl>}
      {spec.kind === 'chart' && <>
        <Chart spec={spec} series={result.data.series.filter((_, index) => !hidden.includes(String(index)))} zh={zh} />
        <div className="inline-viz-legend">{result.data.series.map((series, index) => <EGButton variant="secondary" size="sm" type="button" key={index} aria-pressed={!hidden.includes(String(index))}
          onClick={() => setHidden(current => current.includes(String(index)) ? current.filter(value => value !== String(index)) : [...current, String(index)])}>{series.label}</EGButton>)}</div>
        <details><DisclosureSummary>{zh ? '查看数据' : 'View data'}</DisclosureSummary><div className="inline-viz-table"><table><thead><tr><th>{zh ? '序列' : 'Series'}</th><th>{spec.xLabel || 'x'}</th><th>{spec.yLabel || 'y'}</th></tr></thead><tbody>
          {result.data.series.flatMap((series, index) => series.points.map((point, i) => <tr key={`${index}-${i}`}><td>{series.label}</td><td>{format(point.x)}</td><td>{format(point.y)}</td></tr>))}
        </tbody></table></div></details>
      </>}
    </>}
    {spec.kind === 'map' && <>
      <svg className="inline-viz-plot" viewBox="0 0 660 330" role="img" aria-label={zh ? '经纬度位置示意图' : 'Coordinate map'}>
        <rect x="1" y="1" width="658" height="328" fill="var(--bg-input, var(--bg))" stroke="currentColor" opacity=".3" />
        {[-120, -60, 0, 60, 120].map(lon => <line key={lon} x1={(lon + 180) * 660 / 360} y1="0" x2={(lon + 180) * 660 / 360} y2="330" stroke="currentColor" opacity=".12" />)}
        {[-60, -30, 0, 30, 60].map(lat => <line key={lat} x1="0" y1={(90 - lat) * 330 / 180} x2="660" y2={(90 - lat) * 330 / 180} stroke="currentColor" opacity=".12" />)}
        {spec.markers.map((marker, index) => <g key={index} role="button" tabIndex={0} aria-label={coordinates(marker)} onClick={() => setSelectedMarker(index)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedMarker(index) } }}>
          <circle cx={(marker.lon + 180) * 660 / 360} cy={(90 - marker.lat) * 330 / 180} r={selectedMarker === index ? 8 : 5} fill={COLORS[index % COLORS.length]} /><title>{marker.label}</title>
        </g>)}
      </svg>
      <p className="inline-viz-note">{zh ? '经纬度位置示意，不含地形底图。选择地点查看坐标。' : 'Locations are shown without a basemap. Choose a location to see its coordinates.'}</p>
      <EGSelect native aria-label={locationLabel} value={selectedMarker ?? ''} onChange={event => setSelectedMarker(event.target.value ? Number(event.target.value) : null)}>
        <option value="">{locationLabel}</option>{spec.markers.map((marker, index) => <option key={index} value={index}>{marker.label} · {marker.lat}, {marker.lon}</option>)}
      </EGSelect>
      {selectedMarker !== null && <output>{coordinates(spec.markers[selectedMarker])}</output>}
    </>}
    <details><DisclosureSummary>{zh ? '查看可视化规格' : 'View visualization specification'}</DisclosureSummary><pre>{source}</pre></details>
    {sessionId && <div className="inline-viz-revise">
      <EGTextarea aria-label={zh ? '修改可视化的要求' : 'Requested visualization changes'}
        placeholder={zh ? '例如：加上同比数据，改成柱状图' : 'Add year-over-year data and use a bar chart'}
        value={revision} maxLength={4000} rows={2} onChange={event => setRevision(event.target.value)} />
      <EGButton variant="secondary" size="sm" type="button" disabled={!revision.trim()} onClick={stage}>
        {zh ? '加入修改草稿' : 'Add changes to draft'}
      </EGButton>
    </div>}
    {status && <p role="status">{status === 'staged'
      ? (zh ? '修改要求已加入原任务草稿，请确认后发送。' : 'Changes added to the original task draft. Review it before sending.')
      : diagnostic(status.error, zh)}</p>}
  </section>
}

function Chart({ spec, series, zh }: { spec: Spec; series: ReturnType<typeof evaluateVisualization>['series']; zh: boolean }): React.JSX.Element {
  const points = series.flatMap(s => s.points)
  if (!points.length) return <p>{zh ? '选择至少一组数据以显示图表。' : 'Select at least one series to display the chart.'}</p>
  let minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x))
  let minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y))
  if (spec.chart === 'bar') { minY = Math.min(0, minY); maxY = Math.max(0, maxY) }
  if (minX === maxX) { minX -= 1; maxX += 1 }
  if (minY === maxY) { minY -= 1; maxY += 1 }
  const x = (value: number) => 70 + (value - minX) / (maxX - minX) * 550
  const y = (value: number) => 260 - (value - minY) / (maxY - minY) * 220
  return <svg className="inline-viz-plot" viewBox="0 0 660 310" role="img" aria-label={`${spec.title}${zh ? '，' : ', '}${spec.xLabel || 'x'} / ${spec.yLabel || 'y'}`}>
    {[0, 1, 2, 3, 4].map(i => { const value = minY + (maxY - minY) * i / 4; return <g key={i}><line x1="70" x2="620" y1={y(value)} y2={y(value)} stroke="currentColor" opacity=".13" /><text x="62" y={y(value) + 4} textAnchor="end">{format(value)}</text></g> })}
    <text x="70" y="279">{format(minX)}</text><text x="620" y="279" textAnchor="end">{format(maxX)}</text>
    <text x="345" y="302" textAnchor="middle">{spec.xLabel}</text><text x="70" y="21">{spec.yLabel}</text>
    {series.map((s, index) => <g key={index} fill={COLORS[index % COLORS.length]}>
      {spec.chart === 'line' && <polyline points={s.points.map(p => `${x(p.x)},${y(p.y)}`).join(' ')} fill="none" stroke={COLORS[index % COLORS.length]} strokeWidth="2" />}
      {s.points.map((p, i) => spec.chart === 'bar'
        ? <rect key={i} x={x(p.x) - 4 + index * 2} y={Math.min(y(p.y), y(0))} width={Math.max(1, Math.min(12, 400 / points.length))} height={Math.max(1, Math.abs(y(p.y) - y(0)))}><title>{s.label}: {format(p.x)}, {format(p.y)}</title></rect>
        : <circle key={i} cx={x(p.x)} cy={y(p.y)} r={spec.chart === 'scatter' ? 4 : 2}><title>{s.label}: {format(p.x)}, {format(p.y)}</title></circle>)}
    </g>)}
  </svg>
}
