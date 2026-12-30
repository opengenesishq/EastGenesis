// Independently authored replacement data. The three archived TSX fixture
// sources are missing. Keep the old probe selectors, sizes and match positions.
import { createDefaultBusinessLines } from '../src/shared/business-line-types'
import { businessLineTaskPrompt } from '../src/shared/business-line-task-context'

const assistant = text => ({ kind: 'assistant', blocks: [{ type: 'text', text }] })
const request = text => ({ kind: 'user', text })
const fence = String.fromCharCode(96).repeat(3)
const codeBlock = (language, text) => fence + language + '\n' + text + '\n' + fence
export function makeHistory(size, tall) {
  const mark = '[Read+1.0?]'
  const a = 3, b = Math.floor(size / 2), c = size - 5
  const assistantText = 'Inspect ' + mark + ' in public text.\n\nOnly this answer belongs in the copy.'
  const user = 'Please check ' + mark + ' before completing the work.'
  const prompt = businessLineTaskPrompt(createDefaultBusinessLines().find(line => line.id === 'assistant'), 'Review the example')
  const md = ['A public answer.', '', 'Reference follows.', '',
    '[Readable label](https://offline.invalid/hiddenURLPath)', '', '**sourceMarker**'].join('\n')
  const items = Array.from({ length: size }, (_, i) => i % 2 === 0
    ? assistant('Example reply number ' + i + ' for reading and navigation.')
    : request('Example request ' + i + ' for review.'))
  items[a] = { ...assistant(assistantText), blocks: [
    { type: 'thinking', text: 'privateFixtureOnly secretInternalText' }, { type: 'text', text: assistantText }
  ] }
  items[b] = request(user)
  items[c] = assistant('Last occurrence ' + mark)
  const code = 'const LongCodeBlock = "' + 'long-part-'.repeat(52) + 'endLabel";'
  items[11] = assistant(codeBlock('js', code))
  items[20] = request(prompt)
  const table = values => '|' + values.join('|') + '|'
  const columns = Array.from({ length: 30 }, (_, i) => 'H' + i)
  items[21] = assistant('WideEventGrid\n\n' + [table(columns), table(columns.map(() => '---')),
    table(columns.map((_, i) => 'value-' + i)), table(columns.map((_, i) => 'C' + (i + 3)))].join('\n'))
  items[23] = assistant('ShortGrid\n\n|A|B|\n|---|---|\n|1|2|')
  items[25] = { ...assistant(md), blocks: [{ type: 'thinking', text: 'secretInternalText' }, { type: 'text', text: md }] }
  items[31] = assistant('LongInlinePath ' + String.fromCharCode(96) + 'foldername/'.repeat(34) + 'result.ts' + String.fromCharCode(96))
  items[35] = assistant(codeBlock('caogen-viz', JSON.stringify({ version: 1, kind: 'calculator', title: 'Budget',
    variables: [{ id: 'innerCodeToken', label: 'Hours', min: 1, max: 12, step: 1, value: 5 }],
    metrics: [{ label: 'Total', expression: 'innerCodeToken * 20' }] }, null, 2)))
  items[37] = assistant(codeBlock('caogen-viz', 'invalid data\n'.repeat(110) + 'invalidEndTarget'))
  items[40] = request('LongUserPath ' + 'long-directory/'.repeat(25) + 'result.md')
  items[47] = assistant(Array.from({ length: tall ? 150 : 38 }, (_, i) => 'Paragraph ' + i + '.').join('\n\n') + '\n\nFinalLineAnchor')
  items[51] = { kind: 'notice', level: 'info', text: 'EventNoticeName' }
  items[53] = { kind: 'turn-result', isError: true, subtype: 'error', resultText: 'EventErrorName' }
  items[55] = assistant('LargeToken' + 'w'.repeat(485))
  items[57] = { kind: 'notice', level: 'info', text: '已压缩会话摘要', english: 'Conversation history compressed.' }
  items[58] = assistant('See [public destination](https://offline.invalid/DynamicHit)')
  return {
    items: items.map((item, i) => ({ ...item, id: 'm' + i })),
    expected: { a, b, c, mark, assistant: assistantText, user, prompt, md, code }
  }
}

export function translatedRows(items) {
  const viz = (i, spec) => {
    items[i] = { id: 'm' + i, ...assistant(codeBlock('caogen-viz', JSON.stringify({ version: 1, ...spec }))) }
  }
  viz(59, { kind: 'map', title: 'PointMap', markers: [{ label: 'Example', lat: 24, lon: 59 }] })
  viz(60, { kind: 'chart', title: 'PointChart', series: [{ label: 'Examples', points: [{ x: 1, y: 2 }] }] })
  viz(61, { kind: 'map', title: 'InvalidMap', markers: [{ label: 'Impossible', lat: 120, lon: 11 }] })
  items[63] = { kind: 'notice', id: 'm63', level: 'info', text: 'FallbackMessage' }
  viz(64, { kind: 'calculator', title: 'UnknownSymbol', metrics: [{ label: 'Score', expression: 'missingRate' }] })
  viz(65, { kind: 'chart', title: 'TooManySeries', series: Array(9).fill({ label: 'Example', points: [{ x: 1, y: 1 }] }) })
  viz(66, { kind: 'calculator', title: 'UnknownFunction', metrics: [{ label: 'Score', expression: 'unlisted(7)' }] })
  viz(67, { kind: 'calculator', title: 'NonFinite', metrics: [{ label: 'Score', expression: '1/0' }] })
}

export function changeRow(mode) {
  const source = { visible: 'Visible DynamicHit', revision: 'An amended sentence with DynamicHit in the middle.',
    source: '[destination](https://offline.invalid/DynamicHit)',
    folded: codeBlock('caogen-viz', 'not json\n'.repeat(120) + 'DynamicHit') }
  if (!Object.hasOwn(source, mode)) throw Error('Unexpected mode')
  return { ...assistant(source[mode]), id: 'm58' }
}
