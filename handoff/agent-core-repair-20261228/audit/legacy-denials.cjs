const fs=require('node:fs'), vm=require('node:vm')
const path='test-results/phase2-review-20261224/review.cjs'
const s=fs.readFileSync(path,'utf8')
const marker='async function main() {'
if(s.indexOf(marker)<0) throw Error('missing original harness')
new Function('require',s.slice(0,s.indexOf(marker))+'checkDenials().then(()=>{ console.log(JSON.stringify({scope:"Unmodified checkDenials() from Phase2, isolated from obsolete Sidebar source anchor",checks},null,2)); if(checks.length!==6 || checks.some(row=>!row.matched)) process.exitCode=1 })')(require)

