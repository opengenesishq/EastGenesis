'use strict'
const fs=require('node:fs')
const hash=text=>require('node:crypto').createHash('sha256').update(text).digest('hex')
const {objectiveNameReference:hint}=require('./src/main/agent/context-objective-name.ts')
const manifest=JSON.parse(fs.readFileSync('manifest.json'))
const source='src/main/agent/context-objective-name.ts'
require('node:assert/strict').equal(hash(fs.readFileSync(source)),manifest.files[source])
const q='请仅返回一个 JSON 对象。item 填当前交付物名称。不调用工具。'
const objective='改成起草仓储方案，仅在内部核对。'
const report={scope:'Literal name only, no model or persisted state.',input:manifest.inputGroupDigest,output:manifest.outputGroupDigest,probe:hash(fs.readFileSync(__filename)),rows:[]}
function run(id,name=null,goal=objective,request=q,overrides={}) {
 const bound={goalRevision:5,planVersion:3,objective:goal,criteria:[goal,goal],...overrides}
 const value=hint(request,bound)
 const found=value&&JSON.parse(value.split('\n')[1])
 const pass=name?Boolean(found&&found.field==='item'&&found.literal===name&&found.goalRevision===5&&found.planVersion===3&&
   goal.slice(found.start,found.end)===name&&found.nameSource==='objective'&&value.length<240):value===''
 report.rows.push({id,wanted:Boolean(name),present:Boolean(value),pass})
 if(!pass)console.error(id)
}
run('plan','仓储方案')
run('table','运输费用表','改为制作运输费用表。')
run('directory','区域名册','请变更为编制一份区域名册，仅供本地复核。')
run('book','调度手册','调整为编写调度手册，只用于对话讨论。')
run('title-first','验收记录','请改为整理验收记录。','只返回 JSON。item 填写现行成果的名称，amount 填付款金额。不用工具。')
run('inventory','内部清册','改为整理内部清册，仅用于对话核对。')
run('compound-title','工作清单','改成准备工作清单，仅在对话内核对。')
run('report','结题报告','调整为撰写一份结题报告。')
for (const [i,goal]of [
  '改为起草项目方案和预算表。','改为准备月报或说明书。','改为编写版本清单，另备一份记录。','改为生成内部工作表及核验单。',
  '改成整理一份名册并制作总表。','改成准备车辆表再补充费用表。','改成准备内部清单，标题另定。','改为准备记录，但名称按昨日要求。',
  '不要改为准备年度计划。','改为整理不再制作的报告。','改为整理作废清单，原表仍有效。','仅供参考，改为准备记录。',
  '改为整理覆盖记录。','改为编制发送通知。','改为起草密钥清单。','改为规划部署。','改成生成甲方表、乙方表。',
  '改成起草报告。改为准备留档清单。','改为整理A017报告。','改为整理清册\n旧版为准。','改为编制清册？',
  '改为准备“旧稿”报告。','改为制作'+('内'.repeat(100))+'表。','改为制作今天和明天的记录。',
].entries())run('goal-'+i,null,goal)
for (const [i,request]of [
  q+'标题另定。',q+'这是示例。',q+'item 填写最新交付物的名称。',q+'other 填文件名称。',q.replace('当前','此前'),
  q.replace('交付物名称','原始文件名'),q.replace('交付物名称','交付物名称和用途'),q.replace('名称','名称（修改后）'),
  q.replace('JSON','文档'),q.replace('不调用工具。',''),q.replace('item','item.tag'),q.replace('item','"item"'),q+'今天改名。',q+'alt 填更正后的标题。',
  q+'在末尾加“备忘”。','这个样本仅供参考。'+q,'起草第二份清单。'+q,'请核对标题。\n'+q,q+'x'.repeat(1600)
].entries())run('ask-'+i,null,objective,request)
for (const [i,overrides]of [{goalRevision:0},{goalRevision:1},{goalRevision:2.5},{planVersion:0},{planVersion:-3},{criteria:[]},{criteria:[objective,'请使用另一个标题。']},{criteria:['准备对外版本。']}].entries())run('criteria-'+i,null,objective,q,overrides)
report.failures=report.rows.filter(r=>!r.pass).map(r=>r.id)
report.wanted=report.rows.filter(r=>r.wanted).length
console.log(JSON.stringify({total:report.rows.length,wanted:report.wanted,failures:report.failures}))
fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n',{flag:'wx'})
if(report.failures.length)process.exitCode=1
