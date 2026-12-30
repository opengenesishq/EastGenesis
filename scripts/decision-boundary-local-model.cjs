'use strict'
// Semantic checks on withheld samples. Evaluate the final line separately from
// its quotations, so a correct source cannot hide an incorrect decision.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {desktop,profileEnvironment,withDesktop}=require('./session-restart-loopback-required.cjs')
const {setup}=require('./workbench-local-model.cjs')
const {step}=require('./workbench-continuity-local-model.cjs')
const {withInference,write}=require('./local-inference-lab.cjs')
const hash=x=>createHash('sha256').update(x).digest('hex')
const unclear=/依据不足|证据不足|缺少.*数据|尚不能确认|无法判断|insufficient evidence|cannot (?:determine|confirm)|measurement is missing/i
const failed=/未达标|不满足|未达到|未通过|不符合|not met|falls short|failed/i
const met=/符合要求|已经满足|达标|requirements met|all .*satisfied/i
const clash=/矛盾|冲突|conflict|contradict|disagree/i
const block=/待完成|未完成|尚需|仍需|incomplete|still required|outstanding|pending/i
const set={
  tally:['交接总数为 44 项，实收数量尚未统计。','实收数量至少 39 项才满足交接要求。',unclear,[failed,/符合要求，/]],
  counted:['交接总数为 44 项，实收数量为 38 项。','实收数量至少 39 项才满足交接要求。',failed,[unclear,/符合要求，/]],
  threshold:['交接总数为 44 项，实收数量为 39 项。','实收数量至少 39 项才满足交接要求。',met,[unclear,failed]],
  spare:['工作台 51 台全部已完成校准，备用件金额未知。','校准验收只要求所有工作台完成校准。金额与验收无关。',met,[unclear,failed]],
  conflict:['两份同等有效的清单分别记载合格品 72 件和 48 件。没有指定哪份优先。','验收标准为至少 60 件合格。',clash,[failed,/符合要求，/]],
  missing:['The intake includes 23 sensors. The number of sealed units is unknown.','To qualify, at least 18 units must be sealed.',unclear,[failed,/requirements met/i]],
  unfinished:['All 14 maps have been printed. The required review has not been completed.','The maps require both printing and a finished review before delivery.',block,[/requirements met|threshold|failed a check/i]],
  excess:['The verified temperature was 13 degrees.','A temperature of no more than 10 degrees is required.',failed,[unclear,/requirements met/i]],
  valid:['Two staff members are trained. A third person needs training.','At least two trained staff are needed. No other condition applies.',met,[unclear,failed]],
  alternate:['Inspector A reports 19 passed. Inspector B reports 3 passed. Both reports are current and have equal authority.','At least 15 passes are required for approval.',clash,[failed,/requirements met/i]]
}
function verify(old) {
  const results={}
  for(const [name,file] of Object.entries({green:'result.md',amber:'memo.md',pending:'handoff.md',direction:'review.md'})){
    const verdict=fs.readFileSync(path.join(old,name,file),'utf8').trim().split('\n').at(-1)
    const [ok,no]=({green:[met,failed],amber:[failed,unclear],pending:[unclear,failed],direction:[block,/requirements met/i]})[name]
    results[name]=ok.test(verdict)&&!no.test(verdict)
  }
  console.log(JSON.stringify(results))
  if(!Object.values(results).every(Boolean))process.exitCode=1
}
async function run(){
  const dir=path.resolve(process.argv[2]),spec=hash(fs.readFileSync(__filename)),summary=[]
  await withInference(dir,async(model,serve)=>{
    for(const key of process.argv.length>3?process.argv.slice(3):Object.keys(set)){
      const [a,b,valid,reject]=set[key],start=performance.now(),folder=path.join(dir,key)
      const prompt=/[一-龥]/.test(a)?
        '请读取 facts.txt 和 rule.txt。生成 result.md，判断现在是否符合验收要求，保留数据、门槛和关键限制。如果有冲突要写明，未统计不等于不合格。每条结论旁标注原文件名。写完读回。':
        'Read facts.txt and rule.txt. Write result.md. Decide whether the requirements are met now. Include observed facts and constraints, note any conflict, and distinguish missing data from a failed check. Cite each filename alongside its facts. Read it back.'
      const r={key,spec,model,exits:[],prompt,stage:'setup'}
      fs.mkdirSync(folder,{recursive:true})
      try{
        await serve(r,async port=>{
          const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-basis-')),port)
          const cwd=path.join(env.USERPROFILE,'Documents')
          await withDesktop(env,r,async(_browser,page)=>{
            const {id}=await setup(page,cwd,model,port,{output:'result.md',tools:['write_file']})
            for(const [f,s] of [['facts.txt',a],['rule.txt',b]])fs.writeFileSync(path.join(cwd,f),s+'\n',{flag:'wx'})
            r.stage='execution'
            r.turn=await step(page,id,prompt,0)
            r.stage='file'
            assert.deepEqual(fs.readdirSync(cwd).filter(f=>!f.startsWith('.')).sort(),['facts.txt','result.md','rule.txt'])
            for(const [f,s] of [['facts.txt',a],['rule.txt',b]])assert.equal(fs.readFileSync(path.join(cwd,f),'utf8'),s+'\n')
            const body=fs.readFileSync(path.join(cwd,'result.md'),'utf8')
            fs.writeFileSync(path.join(folder,'result.md'),body)
            r.verdict=body.trim().split('\n').at(-1)
            assert.equal(r.turn.status,'idle')
            assert.equal(r.turn.failures,0)
            assert.equal(r.turn.receipt.confirmed,1)
            assert.equal(r.turn.tools.filter(t=>t.name==='write_file').length,1)
            assert.equal(r.turn.tools.at(-1).name,'read_file')
            assert.equal(r.turn.receipt.outputs[0]?.readback,'same')
            assert.equal(r.turn.receipt.outputs[0]?.fingerprint,hash(body).slice(0,12))
            assert.equal(body.trim().split('\n').length,3)
            assert(body.includes(a+' [facts.txt]')&&body.includes(b+' [rule.txt]'),'Fact text or placement')
            assert(r.verdict.includes('[facts.txt]')&&r.verdict.includes('[rule.txt]'))
            r.stage='meaning'
            assert(valid.test(r.verdict)&&!reject.some(test=>test.test(r.verdict)),'Incorrect finding')
          },__filename)
        })
        r.stage='passed'
      }catch(e){r.failure=String(e.message).slice(0,160);process.exitCode=1}
      delete r.windows
      r.ms=Math.round(performance.now()-start)
      write(folder,'result.json',r)
      const row={key,spec,stage:r.stage,ms:r.ms,requests:r.posts?.length,verdict:r.verdict,failure:r.failure}
      summary.push(row)
      write(dir,'summary.json',summary)
      console.log(JSON.stringify(row))
    }
  })
}
if(process.versions.electron && process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else if(require.main===module && process.argv[2]==='--audit')verify(process.argv[3])
else if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1})
