'use strict'
// Source triage, no automated replacement. Run from inside the evidence directory.
const fs = require('node:fs')
const data = JSON.parse(fs.readFileSync('source/inventory.json', 'utf8'))
const records = data.records
function classify(x) {
  if (x.tag === 'input' && ['file','range','color','datetime-local'].includes(x.type)) {
    return ['保留原生行为','统一外壳与名称，复测系统选择、键盘和取消']
  }
  if (x.tag === 'button') {
    if (x.family === '旧 btn' || x.family === '旧 icon-btn') {
      return ['旧按钮候选','先核对危险操作、提交类型、图标名称、焦点与回调，再接 EGButton']
    }
    return ['复合或定制按钮','核实单选、页签、命令或整行交互，保留方向键与激活语义']
  }
  return ['字段候选','先核对输入法、ref、事件、数值类型和键盘，再选择 EG 表单控件']
}
const out = [['建议分类','区域','相对 src/renderer/src','行','组件','标签','类型','原有样式分类','复验重点']]
const counts = {}, prefs = {}
for (const x of records) {
  const [bucket, gate] = classify(x)
  counts[bucket] = (counts[bucket]||0)+1
  if (x.area === '设置与控制中心') prefs[bucket] = (prefs[bucket]||0)+1
  out.push([bucket,x.area,x.file,x.line,x.component,x.tag,x.type,x.family,gate])
}
const cell = (s) => '"'+String(s).replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"'
process.stdout.write('\uFEFF'+out.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n')
console.error(JSON.stringify({total:records.length,counts,prefs}))
