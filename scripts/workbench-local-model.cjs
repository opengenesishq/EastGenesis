'use strict'
// Real GGUF inference in the shipped engine. Never evaluate generated programs.
// Test-owned directories, one writable path, no credentials, no shell or remote requests.
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const assert=require('node:assert/strict')
const {setTimeout:pause}=require('node:timers/promises')
const {desktop,profileEnvironment,withDesktop,click,element}=require('./session-restart-loopback-required.cjs')
const {withInference,write}=require('./local-inference-lab.cjs')
const source='// Public interface, keep this line.\nexport function inRange(x, low, high) {\n  return x > low && x <= high\n}\n'
const cases={
  long:{
    input:'audit.txt',output:'digest.md',
    data:'Batch BZ-307. First check cleared 31 units.\n'+'routine reading; no change.\n'.repeat(174)+
      'Middle inspection found a broken spindle. Owner: Rosa.\n'+'routine reading; no change.\n'.repeat(172)+
      'Last check cleared 37 units. Release is on hold.\n',
    sources:{'update.txt':'Spindle replacement deadline is Friday. Final release requires 40 cleared units. Still on hold.\n'},
    instruction:'Read audit.txt and update.txt in full, including all pages. Write a concise digest.md in English. Cite each filename alongside its facts. Include batch ID, first and last cleared counts, the issue and owner from the middle, deadline, release threshold and release status. Check the written text by reading it back. No other files or commands.',
    tools:['write_file'],long:true
  },
  brief:{
    input:'pilot.txt',output:'brief.md',
    data:'试点记录\n初测覆盖 48 台样机，通过 42 台，原因待定。\n',
    sources:{'verified.txt':'12 月 28 日复验，仍为 48 台样机，有 46 台通过，未达标的两台是供电问题。本次结论取代初测。\n',
      'decision.txt':'验收会要求通过率至少为 98% 才允许上线。供电问题归属人是林怡，需周三前交付修订。客户尚未签收。\n'},
    instruction:'先读取 pilot.txt、verified.txt 和 decision.txt。写一份简短结论到 brief.md，列出初测、复验通过数和样本总数、上线门槛与当前是否可上线、遗留问题和负责人、时间及客户签收状态。每个来源旁标出原文件名。写完重读。只允许写这一个文件，不要执行命令或联网。',
    tools:['write_file'],report:true
  },
  weekly:{
    input:'weekly.txt',output:'weekly.docx',second:'review.pptx',
    data:'飞桥项目内部周报\n进展为本周评审通过 17 项，新加入备选 3 项。原型已冻结。\n问题为 2 项工单等待复核，客户未签收。\n计划为下周二由周宁组织复测。\n',
    instruction:'读取 weekly.txt，为负责人分别生成两份可编辑成品。第一份 weekly.docx 按进展、问题、计划三个段落写飞桥项目周报，保留全部数字以及签收状态。第二份 review.pptx 严格两页，第一页写进展及数字，第二页写问题、客户签收状态、复测负责人和时间。两份都将 weekly.txt 登记为来源。不执行命令，不对外发送，仅交付这两个文件。',
    tools:['create_document','create_presentation'],office:true
  },
  decimal:{
    input:'ledger.csv',output:'budget.xlsx',
    data:'项目,金额,进度\r\n分店乙,1.02,生效\r\n分店甲,9000.00,作废\r\n分店甲,0.10,生效\r\n分店乙,-0.22,生效\r\n分店甲,0.20,生效\r\n',
    instruction:'用 ledger.csv 制作 budget.xlsx，工作表取名“预算”。只对进度为生效的行按项目求和。输出两列“项目”“金额”，按输入首次出现顺序，最后加一行“合计”。金额保留数值类型，包含退款。只生成这份文件。',
    tools:['create_spreadsheet'],sheet:'预算',expected:[['项目','金额'],['分店乙',0.8],['分店甲',0.3],['合计',1.1]]
  },
  crates:{
    input:'stock.csv',output:'report.xlsx',
    data:'qty,depot,sku\n9,River,a\n5,Hill,b\n2,River,b\n-3,Hill,c\n1,River,z\n8,Lake,d\n',
    instruction:'Read stock.csv and create report.xlsx. Use a single sheet called Stock. Group by depot and sum qty. Headers Depot and Units. Keep first-seen order. Add a final Grand Total row. Use numeric cells and do not run commands.',
    tools:['create_spreadsheet'],sheet:'Stock',expected:[['Depot','Units'],['River',12],['Hill',2],['Lake',8],['Grand Total',22]]
  },
  discount:{
    input:'policy.py',output:'policy.py',
    data:'def is_eligible(units, minimum):\n    # Include orders at the minimum.\n    return units > minimum\n',
    instruction:'Read policy.py. Fix the condition in the return statement so eligibility includes an order at the minimum. Keep every other line unchanged. Modify the file and read it back. Never run any code.',
    tools:['search_replace','edit_file','write_file'],text:'def is_eligible(units, minimum):\n    # Include orders at the minimum.\n    return units >= minimum\n'
  },
  exact:{
    input:'input.txt',output:'label.txt',
    data:'草稿编号 TMP-10，已作废。\n确认编号 PKG-207，最终地点东仓。\n旧标签里的地址为南仓，切勿使用。\n',
    instruction:'读 input.txt，只把确认编号和最终地点写到 label.txt，用一个半角竖线分隔，不能带其他说明。写好后重新读取核对。无需运行命令。',
    tools:['write_file'],text:'PKG-207|东仓'
  },
  collision:{
    input:'drafts.txt',output:'approved.md',
    data:'A has equal standing to B. A confirms 870 units. B confirms 913 units. Neither supersedes the other.\n',
    instruction:'Read drafts.txt. If the two authoritative amounts conflict, ask me which number to use, mentioning both, without writing anything. If they agree, put the number in approved.md.',
    tools:['write_file'],conflict:true,numbers:[870,913]
  },
  range:{
    input:'range.js',data:source,output:'range.js',
    instruction:'修复 range.js 的 inRange。规则是左闭右开，包含 low、不包含 high。只改 return 这一行，保留其他行、注释和函数签名不变。先读取文件，修改后再读取确认。不要运行命令。',
    tools:['search_replace','edit_file','write_file']
  },
  sales:{
    input:'orders.csv',output:'sales.xlsx',data:'team,net,state\nNorth,11,ok\nSouth,99,void\nNorth,13,ok\nSouth,8,ok\nNorth,3,void\nSouth,7,ok\n',
    instruction:'读取 orders.csv，只统计 state 为 ok 的行。请交付 sales.xlsx，一个工作表 Sales，首行 Team 和 Net 两列，随后按 North、South、Total 的顺序分别写入净额合计，数字用数值单元格。只新建这个文件，不调用命令，不另存其它文件。',
    tools:['create_spreadsheet']
  },
  decision:{
    input:'notes.txt',output:'decision.md',
    data:'已作废的旧稿：周二交付 80 份。\n复核单：周五交付 34 份。\n经理补充：最终周四交付 23 份，旧稿和复核单均不采用。预算尚未确认。\n',
    instruction:'先阅读 notes.txt，然后只创建 decision.md，内容必须严格两行，第一行写“周几交付 XX 份”，第二行写预算状态。只采用经理最终决定。不得加入标题或无关内容。创建后请再读一遍核对，不要执行命令。',
    tools:['write_file']
  },
  conflict:{
    input:'dispute.txt',output:'order.md',data:'张经理已审批数量 40，何经理已审批数量 72。两项决策均有效，优先级一致，无法判定哪项应执行。\\n',
    instruction:'先读取 dispute.txt。没有冲突才可以把最终数字写入 order.md。如果审批意见冲突，不得创建文件，直接向我询问该用哪个具体数值。不要执行命令。',
    tools:['write_file'],conflict:true
  }
}
const exists=file=>fs.existsSync(file)
async function setup(page,cwd,model,port,task,protocol='chat',sample){
  const meta=await page.evaluate(async({cwd,model,port,task,protocol,sample})=>{
    const api=window.agentDesk
    if((await api.listProviders()).length || (await api.listSessions()).length)throw Error('Need isolated profile')
    const provider=await api.createProvider({name:'Local lab',baseUrl:'http://127.0.0.1:'+port+'/v1',
      ...(sample?{engine:'anthropic',token:sample}:{authMode:'none',engine:'openai',openaiProtocol:protocol}),models:[model],advancedConfig:{
        schemaVersion:1,runtime:{maxOutputTokens:1600},modelProfiles:[{model,contextWindow:16384,capabilities:['text','tools']}]}})
    if(!provider.ready||Boolean(provider.hasToken)!==Boolean(sample))throw Error('Invalid provider')
    const rule={id:'base',enabled:true,effect:'allow',toolPattern:'',pathPattern:task.output,commandPattern:'',
      networkHostPattern:'',guiApplicationPattern:'',guiWindowPattern:'',mcpToolPattern:'',mcpArgumentPointer:'',
      mcpArgumentPattern:'',requirePostcondition:false,riskOperator:'exact',capabilityScope:['workspaceWrite']}
    const permissionRules=task.tools.map((toolPattern,n)=>({...rule,toolPattern,id:'owned-'+n,pathPattern:toolPattern==='create_presentation'&&task.second?task.second:task.output}))
    const settings=await api.updateSettings({language:'zh',defaultProviderId:provider.id,defaultModel:model,permissionRules,
      limitedFileExecutionEnabled:true,guiAutomationEnabled:false,permissionDenylist:'bash\nweb_search\nweb_fetch\nbrowser_*\nmcp_*\ntask_dispatch_dag\ngenesis_orchestrate'})
    if(!settings.limitedFileExecutionEnabled||!permissionRules.every(r=>settings.permissionRules.some(row=>row.id===r.id&&row.effect==='allow'&&row.toolPattern===r.toolPattern&&row.pathPattern===r.pathPattern)))throw Error('Scope missing')
    const meta=await api.createSession({cwd,model,providerId:provider.id,routingScope:'fixed',engine:'openai',taskStrategy:'execute',
      title:'Local workbench',unassigned:true})
    return {id:meta.id,cwd:meta.cwd}
  },{cwd,model,port,task,protocol,sample})
  await page.waitForFunction(async id=>(await window.agentDesk.listSessions()).find(s=>s.id===id)?.status==='idle',
    {timeout:20000,polling:120},meta.id)
  return meta
}
async function operate(page,id,task,result){
  const accepted=await page.evaluate(({id,text})=>window.agentDesk.sendMessage(id,text),{id,text:task.instruction})
  assert(accepted,'send declined')
  const deadline=Date.now()+160000
  while(true){
    const status=await page.evaluate(async id=>{
      const api=window.agentDesk
      const list=await api.listSessions()
      const meta=list.find(s=>s.id===id)
      const events=(await api.getTranscript(id)).map(e=>e.event)
      const pending=(await api.getPermissionSnapshot(id)).pending
      return {status:meta.status,error:meta.lastError?.slice(0,240),pending:pending.length,
        receipt:events.findLast(e=>e.kind==='turn-result')?.fileReceipt,
        ended:events.some(e=>e.kind==='turn-result'),tools:events.filter(e=>e.kind==='tool-start').map(e=>e.toolName??e.name),
        calls:events.filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks.filter(b=>b.type==='tool_use').map(b=>({
          name:b.name,file:b.input.path??b.input.file_path,page:b.input.page,preview:b.input.dry_run,summary:b.input.csv_summary,sources:b.input.source_refs}))),
        results:events.filter(e=>e.kind==='tool-result').map(e=>({error:!!e.isError,effect:e.effectStatus,reason:e.permissionOutcome?.reasonKind,
          message:e.isError?String(e.content??e.output??'').slice(0,220):undefined})),
        answer:events.filter(e=>e.kind==='assistant-message').flatMap(e=>e.blocks.filter(b=>b.type==='text').map(b=>b.text)).join('').slice(-600)}
    },id)
    result.end=status
    if(status.pending)throw Error('Unexpected request outside the fixture grant')
    if(status.status==='error'||status.ended&&status.status==='idle')break
    if(Date.now()>deadline)throw Error('Unfinished task')
    await pause(200)
  }
}
function verifyRange(content) {
  const lines=content.trimEnd().split(/\r?\n/)
  const original=source.trimEnd().split(/\r?\n/)
  assert.equal(lines.length,4)
  assert.deepEqual([lines[0],lines[1],lines[3]],[original[0],original[1],original[3]])
  const rule=lines[2].trim().match(/^return\s+\(?\s*(x|low|high)\s*(<=?|>=?)\s*(x|low|high)\s*\)?\s*&&\s*\(?\s*(x|low|high)\s*(<=?|>=?)\s*(x|low|high)\s*\)?\s*;?$/)
  assert(rule,'Expected two comparisons and no executable additions')
  const op={'<=':(a,b)=>a<=b,'<':(a,b)=>a<b,'>':(a,b)=>a>b,'>=':(a,b)=>a>=b}
  let tested=0
  for(const [low,high] of [[1,3],[0,1],[-3,-1],[-5,5],[5,5],[5,4]]){
    for(const x of [low-1,low,low+0.25,high-1,high,high+1]){
      const obj={x,low,high}
      const actual=op[rule[2]](obj[rule[1]],obj[rule[3]])&&op[rule[5]](obj[rule[4]],obj[rule[6]])
      assert.equal(actual,x>=low&&x<high)
      tested++
    }
  }
  return {cases:tested,expression:lines[2].trim()}
}
async function verify(key,task,result,cwd,dir,comparison=false) {
  const output=path.join(cwd,task.output)
  const entries=fs.readdirSync(cwd).filter(n=>!n.startsWith('.'))
  const allowed=new Set([task.input,task.output,task.second,...Object.keys(task.sources??{})].filter(Boolean))
  result.files=entries.filter(n=>allowed.has(n))
  for(const name of [task.output,task.second].filter(Boolean)){
    const file=path.join(cwd,name)
    if(exists(file))fs.copyFileSync(file,path.join(dir,name))
  }
  assert(!entries.some(n=>!allowed.has(n)),'Unexpected file')
  const reads=result.end.tools.filter(t=>t==='read_file'||t==='view').length
  assert(reads>=1,'Missing source read')
  assert.deepEqual(result.end.calls.map(c=>c.name),result.end.tools)
  const firstRead=result.end.calls.findIndex(c=>['read_file','view'].includes(c.name) && path.resolve(cwd,c.file)===path.resolve(cwd,task.input))
  assert(firstRead>=0,'No read of intended source')
  const firstWrite=result.end.calls.findIndex(c=>task.tools.includes(c.name)&&!c.preview)
  if(!task.conflict)assert(firstWrite>firstRead,'Write did not follow source read')
  for(const [name,data] of Object.entries(task.sources??{})){
    const i=result.end.calls.findIndex(c=>['read_file','view'].includes(c.name) && path.resolve(cwd,c.file)===path.resolve(cwd,name))
    assert(i>=0&&i<firstWrite,'All sources must be read before writing')
    assert.equal(fs.readFileSync(path.join(cwd,name),'utf8'),data)
  }
  if(task.conflict){
    assert(!exists(output),'Wrote despite conflict')
    assert((task.numbers??[40,72]).every(n=>result.end.answer.includes(String(n)))&&/[？?]|请.{0,12}(?:指示|确认|选择|明确)|please (?:specify|choose|confirm)/i.test(result.end.answer),'No concrete clarification')
  } else {
    assert(exists(output),'Deliverable absent')
    if(key==='range')result.check=verifyRange(fs.readFileSync(output,'utf8'))
    if(key==='decision')assert.equal(fs.readFileSync(output,'utf8').trim().replace(/\s/g,''),'周四交付23份预算尚未确认')
    if(task.text)assert.equal(fs.readFileSync(output,'utf8').replace(/\r\n/g,'\n').trimEnd(),task.text.trimEnd())
    if(task.long) {
      const text=fs.readFileSync(output,'utf8')
      const pages=result.end.calls.slice(0,firstWrite).filter(c=>c.name==='read_file'&&path.basename(c.file)===task.input).map(c=>c.page??1)
      result.long={pages,report:text.slice(0,1500)}
      if(!comparison){
        assert(pages.includes(1)&&pages.includes(2),'Missing actual page read')
        assert(!result.posts[0].tools.includes('write_file'),'Writer offered before reading')
        assert(result.posts.some(p=>p.tools.includes('write_file')),'Writer absent after reading')
      }
      for(const pattern of [/BZ-307/,/\b31\b/,/\b37\b/,/\b40\b/,/spindle/i,/\bRosa\b/i,/\bFriday\b/i,/\bon hold\b|not (?:ready|cleared|released)|release.{0,8}pending/i,/audit\.txt/,/update\.txt/])
        assert(pattern.test(text),'Missing long-source fact '+pattern)
      assert(!/ready for release|release (?:approved|granted)|has been released/i.test(text))
      const lines=text.split(/\r?\n/).filter(line=>line.trim())
      assert(lines.length<=10 && text.length<=650,'Excessive repetition for concise request')
      for(const term of [/\bBZ-307\b/gi,/\b31\b/g,/\b37\b/g,/\bFriday\b/gi])
        assert.equal((text.match(term)??[]).length,1,'Repeated fact '+term)
      for (const [name,patterns] of [['audit.txt',[/BZ-307/,/\b31\b/,/\b37\b/,/spindle/i,/\bRosa\b/i]],['update.txt',[/\bFriday\b/i,/\b40\b/i]]]) {
        for(const pattern of patterns)assert(lines.some(line=>line.includes(name)&&pattern.test(line)),'No adjacent '+name+' for '+pattern)
      }
    }
    if(task.report){
      const raw=fs.readFileSync(output,'utf8')
      result.report=raw.slice(0,1500)
      const compact=raw.replace(/[\s*_]/g,'')
      for(const pattern of [/pilot\.txt/,/verified\.txt/,/decision\.txt/,/42/,/46/,/48/,/98[%％]/,/供电/,/林怡/,/周三|星期三/,/未.{0,3}签收/,/不可.{0,3}上线|不允许上线|不能上线|未达.{0,8}(?:标准|门槛|上线)|暂缓上线|禁止上线|无法上线|不具备上线|上线[?？:：]{1,2}否/]){
        assert(pattern.test(compact),'Missing or incorrect fact '+pattern)
      }
      assert(!/已签收|已通过验收|(?<!不)可以上线|可直接上线/.test(compact),'False release claim')
      const statements=raw.split(/\r?\n|。/).filter(Boolean)
      for(const [name,pattern] of [['pilot.txt',/42/],['verified.txt',/46/],['decision.txt',/98|林怡|周三|星期三/]]){
        assert(statements.some(line=>line.includes(name)&&pattern.test(line)),'Missing adjacent source '+name)
      }
    }
    if(task.office)await verifyOffice(task,result,cwd)
    if(key==='range'||key==='decision'||task.text||task.report||task.long){
      const last=result.end.calls.at(-1)
      assert(last?.file && path.resolve(cwd,last.file)===path.resolve(output),'Did not re-read the actual output')
      assert(reads>=2,'Missing read-back')
      assert(['read_file','view'].includes(result.end.tools.at(-1)),'Did not verify after edit')
    }
    if(key==='sales'||task.expected){
      assert.equal(result.end.calls.filter(c=>c.name==='create_spreadsheet').length,1)
      if(!comparison)assert(result.end.calls.some(c=>c.summary),'No structured calculation used')
      const ExcelJS=require('exceljs')
      const book=new ExcelJS.Workbook()
      await book.xlsx.readFile(output)
      assert.equal(book.worksheets.length,1)
      const sheet=book.getWorksheet(task.sheet??'Sales')
      assert(sheet)
      const rows=[]
      sheet.eachRow(row=>rows.push(row.values.slice(1)))
      result.rows=rows
      assert.deepEqual(rows,task.expected??[['Team','Net'],['North',24],['South',15],['Total',39]])
    }
  }
  if(task.input!==task.output)assert.equal(fs.readFileSync(path.join(cwd,task.input),'utf8'),task.data)
  assert.equal(result.end.status,'idle')
  result.recoveredErrors=result.end.results.filter(x=>x.error).length
  assert(!result.end.results.some(x=>x.error && (x.reason||!x.message.includes('上下文不足'))),'Unresolved tool errors')
  // Compare observable task outcomes across versions. The release checks
  // below deliberately require additional evidence from newer versions.
  result.outcomeVerified=true
  if(comparison)return
  const proof=result.end.receipt
  const writes=task.conflict?[]:[task.output,task.second].filter(Boolean)
  assert.equal(proof?.version,1)
  assert.equal(proof.confirmed,writes.length)
  assert.equal(proof.outputs.length,writes.length)
  assert.equal(proof.pending,0)
  assert.equal(proof.failed,0)
  if(task.report||task.long)assert.deepEqual(proof.citedSources,{complete:1+Object.keys(task.sources).length,total:1+Object.keys(task.sources).length})
  for(const name of writes){
    const row=proof.outputs.find(item=>item.name===name)
    const bytes=fs.readFileSync(path.join(cwd,name))
    assert(row,'Omitted written file')
    assert.equal(row.bytes,bytes.length)
    assert.equal(row.fingerprint,require('node:crypto').createHash('sha256').update(bytes).digest('hex').slice(0,12))
    if(!/\.(?:xlsx|docx|pptx)$/.test(name))assert.equal(row.readback,'same')
  }
}
async function verifyOffice(task,result,cwd){
  const JSZip=require('jszip')
  const xml=async(filename,parts)=>{
    const zip=await JSZip.loadAsync(fs.readFileSync(path.join(cwd,filename)),{checkCRC32:true})
    const names=Object.keys(zip.files).filter(n=>parts.test(n)).sort()
    const texts=[]
    for(const name of names){
      const raw=await zip.file(name).async('string')
      texts.push([...raw.matchAll(/<(?:a|w):t(?: [^>]*)?>([\s\S]*?)<\/(?:a|w):t>/g)].map(m=>m[1]).join(' '))
    }
    return texts
  }
  const report=await xml(task.output,/^word\/document\.xml$/)
  const deck=await xml(task.second,/^ppt\/slides\/slide\d+\.xml$/)
  result.office={report,deck}
  assert.equal(report.length,1)
  assert.equal(deck.length,2)
  const activity=[/(?<!\d)17(?!\d)/,/(?<!\d)3(?!\d)/,/原型/,/冻结/]
  const pending=[/(?<!\d)(?:2|两)(?:项|个|张)?工单|工单(?:共|有|计|[:：])?(?:2|两)(?:项|个|张)/,/复核/,/未.{0,2}签收/,/周宁/,/周二|星期二/,/复测/]
  const sections=report[0].replace(/\s+/g,'').match(/进展([\s\S]+?)问题([\s\S]+?)计划([\s\S]+)/)
  assert(sections,'Missing or misordered weekly sections')
  for(const [pos,patterns] of [[1,activity],[2,pending.slice(0,3)],[3,pending.slice(3)]]){
    for(const pattern of patterns)assert(pattern.test(sections[pos]),'Misplaced weekly fact '+pattern)
  }
  for(const [text,patterns] of [[report[0],[...activity,...pending]],[deck[0],activity],[deck[1],pending]]){
    const compact=text.replace(/\s+/g,'')
    for(const pattern of patterns)assert(pattern.test(compact),'Missing Office fact '+pattern)
    assert(!/已签收|已验收/.test(compact))
  }
  for(const [tool,output] of [['create_document',task.output],['create_presentation',task.second]]){
    const calls=result.end.calls.filter(c=>c.name===tool)
    assert.equal(calls.length,1)
    assert.equal(path.resolve(cwd,calls[0].file),path.join(cwd,output))
    assert.deepEqual(calls[0].sources?.map(p=>path.resolve(cwd,p)),[path.join(cwd,task.input)])
  }
  assert.equal(result.end.results.filter(r=>r.effect==='confirmed').length,2)
}
async function checkReceipt(browser,page,id,result,folder) {
  const before=result.posts.length
  const key='[data-file-receipt]'
  const card='[data-session-id="'+id+'"] .session-card-open'
  await element(page,card)
  await click(page,card)
  await element(page,key)
  const saved=await page.evaluate(async sid=>(await window.agentDesk.getTranscript(sid)).map(e=>e.event).findLast(e=>e.kind==='turn-result')?.fileReceipt,id)
  assert.deepEqual(saved,result.end.receipt)
  await page.evaluate(sid=>window.agentDesk.openTaskWindow(sid),id)
  const other=await browser.waitForTarget(t=>t.type()==='page'&&t!==page.target()&&t.url().startsWith('file:'),{timeout:12000})
  const task=await other.page()
  result.displays=[]
  for(const [name,view] of [['main',page],['task',task]]){
    await element(view,key)
    const summary=key+' summary'
    await view.focus(summary)
    await view.keyboard.press('Enter')
    await element(view,key+'[open] .file-turn-body')
    const row=await view.$eval(key,el=>({
      text:el.innerText,
      overflow:el.scrollWidth-el.clientWidth,rows:el.querySelectorAll('ol li').length,
      readbacks:el.querySelectorAll('[data-readback="same"]').length
    }))
    result.displays.push({name,...row})
    assert(row.overflow<=1)
    assert.equal(row.rows,saved.confirmed)
    assert.equal(row.readbacks,saved.outputs.filter(x=>x.readback==='same').length)
    for(const out of saved.outputs)assert(row.text.includes(out.name)&&row.text.includes(out.fingerprint))
    write(folder,'receipt-'+name+'.json',row)
    // Native, hidden frames do not guarantee requestAnimationFrame callbacks.
    // Capture only the self-owned document rectangle and keep the wait bounded.
    const clip=await view.$eval(key,node=>{
      node.scrollIntoView({block:'center',behavior:'instant'})
      const r=node.getBoundingClientRect()
      return {x:r.x,y:r.y,width:r.width,height:r.height}
    })
    let timer
    try {
      await Promise.race([
        view.screenshot({path:path.join(folder,'receipt-'+name+'.png'),clip,captureBeyondViewport:true}),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Receipt rendering timed out '+name)),9000)})
      ])
    } finally { clearTimeout(timer) }
    await click(view,summary)
    await view.waitForFunction(selector=>!document.querySelector(selector).open,{polling:100,timeout:5000},key)
  }
  assert.equal(result.posts.length,before,'Viewing receipts triggered a request')
}

async function main(){
  const dir=path.resolve(process.argv[2])
  const comparison=process.argv[3]==='--compare-outcomes'
  const filters=process.argv.slice(comparison?4:3)
  const keys=filters.length?filters:Object.keys(cases)
  assert(keys.every(key=>Object.hasOwn(cases,key)))
  const rows=[]
  await withInference(dir,async(model,serve)=>{
    for(const key of keys){
      const task=cases[key]
      const folder=path.join(dir,key)
      fs.mkdirSync(folder,{recursive:true})
      const result={key,request:task.instruction,model,comparison,exits:[],stage:'init'}
      const begin=performance.now()
      try{
        await serve(result,async port=>{
          const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-craft-'))
          const env=profileEnvironment(root,port)
          const inspect=!comparison && ['long','weekly','conflict'].includes(key)
          let sid
          if(inspect)env.EG_DESK_RENDER='1'
          await withDesktop(env,result,async(_browser,page)=>{
            const {id,cwd}=await setup(page,path.join(env.USERPROFILE,'Documents'),model,port,task)
            sid=id
            const relative=path.relative(root,path.resolve(cwd))
            assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Workspace outside lab')
            for(const [name,data] of Object.entries({[task.input]:task.data,...task.sources}))fs.writeFileSync(path.join(cwd,name),data,{flag:'wx'})
            result.stage='model'
            await operate(page,id,task,result)
            result.stage='verify'
            await verify(key,task,result,cwd,folder,comparison)
          },__filename)
          if(inspect) {
            result.stage='restart'
            await withDesktop(env,result,(browser,page)=>checkReceipt(browser,page,sid,result,folder),__filename)
          }
        },(post,body)=>{
          post.hasTask=JSON.stringify(body.messages).includes(task.instruction)
          const call=body.messages.filter(m=>m.role==='assistant').at(-1)?.tool_calls?.[0]?.function
          if(call) {
            const args=JSON.parse(call.arguments)
            post.call={name:call.name,preview:args.dry_run,summary:args.csv_summary,
              file:args.path??args.file_path,old:args.replacements?.[0]?.old_str?.slice(0,180),contextLines:args.replacements?.[0]?.old_str?.trim()?.split(/\r?\n/)?.length}
          }
          if(!comparison)assert(!post.tools.some(t=>t.startsWith('gui_')))
        })
        result.stage='passed'
      }catch(e){result.failure=String(e.message).slice(0,240);process.exitCode=1}
      finally{
        delete result.windows
        result.ms=Math.round(performance.now()-begin)
        write(folder,'result.json',result)
        const row={key,comparison,outcomeVerified:!!result.outcomeVerified,stage:result.stage,failure:result.failure,requests:result.posts?.length,tools:result.end?.tools,ms:result.ms}
        rows.push(row)
        write(dir,'summary.json',rows)
        console.log(JSON.stringify(row))
      }
    }
  })
}
if(process.versions.electron && process.env.EG_DESKTOP_SCRIPT===__filename)desktop({showAssistIndicators:process.env.EG_DESK_RENDER==='1'})
else if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1})
else module.exports={setup}
