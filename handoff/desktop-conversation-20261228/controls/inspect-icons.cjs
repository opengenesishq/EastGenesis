// From a source copy, run node <path>/inspect-icons.cjs before|after <new-output-dir>.
const fs = require('node:fs'), path = require('node:path'), child = require('node:child_process')
const [phase, dir] = process.argv.slice(2)
if (!['before', 'after'].includes(phase) || !dir) throw new Error('Expected phase and an empty destination')
const source = fs.readFileSync(path.resolve(__dirname, '../integration/run.cjs'), 'utf8')
const collect = () => toolButtons.map(button => {
  const svg = button.querySelector('svg')
  const css = getComputedStyle(button)
  const box = button.getBoundingClientRect()
  const g = svg?.getBoundingClientRect()
  return {name:button.getAttribute('aria-label')||button.title, class:button.className, width:box.width,height:box.height,radius:css.borderRadius,border:css.borderTopWidth,fill:css.backgroundColor,
    svg:svg?.getAttribute('class'), iconWidth:g?.width,iconHeight:g?.height,stroke:svg?getComputedStyle(svg).strokeWidth:null,
    offsetY:g ? Math.round((g.y+g.height/2-box.y-box.height/2)*100)/100 :null}
})
const instrumented=source.replace('tools:toolButtons.map(rect)','tools:toolButtons.map(rect),iconMetrics:('+collect.toString()+')()')
if(instrumented===source) throw Error('Could not instrument the renderer measurement')
fs.mkdirSync(dir)
const runner=path.resolve(dir,'inspect-run.cjs')
fs.writeFileSync(runner,instrumented,{flag:'wx'})
child.execFileSync(process.execPath,[runner,phase,path.resolve(dir)],{stdio:'inherit'})
const report=JSON.parse(fs.readFileSync(path.resolve(dir,'measurements.json')))
const scenes=report.screens.filter(s=>s.name.endsWith('-home')||s.name.endsWith('-chat')||s.name.endsWith('-running'))
fs.writeFileSync(path.join(dir,'icons.json'),JSON.stringify({summary:report.summary,scenes:scenes.map(s=>({scene:s.name,controls:s.iconMetrics}))},null,2)+'\n',{flag:'wx'})
