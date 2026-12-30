'use strict'
// Check the real editable OOXML, as well as the bounds used by the generator.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { createHash } = require('node:crypto')
const JSZip = require('jszip')
const { layoutPresentationSlide } = require('../src/main/agent/tools/presentation-layout.ts')
const {
  buildOfficeArtifactEffectTarget,
  executeOfficeArtifactTool
} = require('../src/main/agent/tools/office-artifact.ts')

const slides = [
  { title: '概览', body: '', bullets: [] },
  { title: 'A short English title', body: 'The delivery check is complete.', bullets: [] },
  { title: '分批验证', body: '进展\n覆盖 7 个区域，3 项待确认。', bullets: ['试制', '小批交付', '签收'] },
  { title: 'Long headings can extend to the second line without touching the first paragraph in this example',
    body: 'Several paragraphs.\r\nA second line.', bullets: ['Group one', 'Group two'] },
  { title: '审批待办', body: '', bullets: ['补充材料', '查看检查结果', '签收和归档'] },
  { title: '审批结果及后续工作安排需要与负责人和评审团逐一沟通并核对进度',
    body: '本次文件仅用于排版测试。', bullets: ['1. 传播范围仅限内部。', '2. 评审团本周复核排期。'] },
  { title: 'Metrics', body: '', bullets: Array.from({ length: 10 }, (_, i) => 'Line ' + (i + 1)) }
]
const dense = [
  { title: '标题'.repeat(120), body: 'a', bullets: [] },
  { title: 'Page', body: 'Part 1\n'.repeat(400), bullets: [] },
  { title: '过密', body: '正文', bullets: Array(100).fill('请核对') }
]

async function test() {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'eg-layout-'))
  const hashes = {}
  for (const slide of slides) {
    const l = layoutPresentationSlide(slide)
    assert(Object.values(l).every(Number.isFinite))
    assert(l.titleY >= 0.86 && l.titleSize >= 35)
    assert(l.bodySize >= 16 && l.bulletSize >= 15)
    assert(l.titleY + l.titleH <= l.bodyY + 1e-6)
    assert(l.bodyY + l.bodyH <= l.bulletsY + 1e-6)
    assert(l.bulletsY + l.bulletsH <= 6.661)
    assert.equal(l.bodyH === 0, !slide.body)
    assert.equal(l.bulletsH === 0, !slide.bullets.length)
  }
  for (const slide of dense) {
    assert.throws(() => layoutPresentationSlide(slide), /过密/)
    await assert.rejects(buildOfficeArtifactEffectTarget('create_presentation', {
      title: '内部', path: 'dense.pptx', slides: [slides[0], slide]
    }, root), /过密/)
    assert(!fs.existsSync(path.join(root, 'dense.pptx')))
  }
  const produce = async (name, input) => {
    const first = await buildOfficeArtifactEffectTarget(name, input, root)
    const again = await buildOfficeArtifactEffectTarget(name, input, root)
    assert.equal(first.expectedSha256, again.expectedSha256)
    const saved = await executeOfficeArtifactTool(name, input, root, first)
    const bytes = fs.readFileSync(path.join(root, input.path))
    const hash = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
    assert.equal(hash, first.expectedSha256)
    assert.equal(hash, saved.sha256)
    hashes[input.path] = hash
    return JSZip.loadAsync(bytes, { checkCRC32: true })
  }
  const deck = await produce('create_presentation', { title: 'Internal', path: 'layout.pptx', slides })
  assert.equal(Object.keys(deck.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length, slides.length)
  for (const [i, slide] of slides.entries()) {
    const xml = await deck.file('ppt/slides/slide' + (i + 1) + '.xml').async('string')
    const boxes = Array.from(xml.matchAll(/<p:sp>[\s\S]*?<\/p:sp>/g), m => m[0])
    const heading = boxes.find(b => b.includes('<a:t>' + slide.title + '</a:t>'))
    assert(heading, 'Heading is editable and belongs to this page')
    assert(Number(heading.match(/\bsz="(\d+)"/)?.[1]) >= 3500)
    assert(!xml.includes('<p:pic>'))
    for (const text of [...slide.body.split(/\r?\n/), ...slide.bullets].filter(Boolean))
      assert(xml.includes('<a:t>' + text + '</a:t>'), text)
    for (const box of boxes) {
      const rect = box.match(/<a:off x="(\d+)" y="(\d+)"\/>\s*<a:ext cx="(\d+)" cy="(\d+)"\/>/)
      assert(rect, 'Expected native position and dimensions')
      const [x,y,w,h] = rect.slice(1).map(Number)
      assert(x+w <= 12192000 && y+h <= 6858000)
    }
  }
  for (const paired of [true, false]) {
    const headings = ['进展', '问题', '计划']
    const paragraphs = ['A 已评审', 'B 尚未签收', 'C 下周复测']
    if (!paired) paragraphs.push('D 说明\n补充')
    const book = await produce('create_document', {
      title: '项目周报', path: (paired ? 'paired' : 'unpaired') + '.docx', headings, paragraphs
    })
    const word = await book.file('word/document.xml').async('string')
    assert(word.includes('Microsoft YaHei'))
    const parts = Array.from(word.matchAll(/<w:p>[\s\S]*?<\/w:p>/g), m => m[0])
    const runs = parts.map(p => Array.from(p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g), m => m[1]).join('\n'))
    assert.deepEqual(runs, ['项目周报', ...(paired
      ? headings.flatMap((name, i) => [name, paragraphs[i]]) : [...headings, ...paragraphs])])
    assert(parts[0].includes('w:val="Title"'))
    for (let i=1; i<parts.length; i++) assert.equal(parts[i].includes('w:val="Heading1"'), headings.includes(runs[i]))
  }
  console.log(JSON.stringify({ slides: slides.length, denseRejected: dense.length, paired: true, unpaired: true, hashes }))
}
test().catch(error => { console.error(error); process.exitCode = 1 })
