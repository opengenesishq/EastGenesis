'use strict'
// Execute this read-only probe from the EastGenesis project root. Synthetic fixtures only.
// Production methods under test are compiled from the current TypeScript AST.
// Transport and the event source are stubbed. The context pack writes to a fresh temp directory.
const {createRequire}=require('node:module')
const fs=require('node:fs'), os=require('node:os'), path=require('node:path')
const root=process.cwd(), req=createRequire(path.join(root,'package.json'))
const ts=req('typescript'), esbuild=req('esbuild'),assert=require('node:assert/strict')
const work=fs.mkdtempSync(path.join(os.tmpdir(),'eg-compression-case-'))
const file='src/main/openaiEngine.ts'
delete process.env.CAOGEN_CONTEXT_WINDOW_TOKENS
const src=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
const cls=src.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='OpenAIEngine')
const names=['runChatCompletion','compressHistoryIfNeeded','rebuildChatHistory','currentContextUsage','recordContextUsage','summarize']
const methods=names.map(name=>cls.members.find(n=>ts.isMethodDeclaration(n)&&n.name.getText(src)===name).getText(src)).join('\n')
const buildChatContent=src.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='buildChatContent').getText(src)
const out=path.join(work,'fixture.cjs')
esbuild.buildSync({stdin:{resolveDir:root,loader:'ts',contents:[
 "import { planCompressionBoundary, evaluateContextUsage, estimateContextTokens, DEFAULT_KEEP_RECENT_MESSAGES } from './src/main/agent/context-compressor'",
 "import { restoreContextPack, persistContextPack } from './src/main/agent/context-pack-persistence'",
 "import { rebuildOpenAiTextHistory } from './src/main/openai-text-history'",
 "import { assertNativeRequestContext } from './src/main/model/native-request-cost'",
 "import { boundedOpenAiRequestBody } from './src/main/model/native-output-limit'",
 "const app={getPath:()=>"+JSON.stringify(work)+"}, MAX_TOOL_ITERATIONS=40, OPENAI_CODING_TOOLS=[]",
 "const isModelAttemptPersistenceError=()=>false, adaptChatCompletionRequest=body=>({body,warnings:[]}), openAiEndpoint=()=>'',applyProviderRequestOverrides=(_,url,body)=>({url,body}),openAIRequestHeaders=()=>({})",
 buildChatContent,
 'class Harness {',methods,'}',
 'export { Harness, assertNativeRequestContext, boundedOpenAiRequestBody,planCompressionBoundary,evaluateContextUsage,estimateContextTokens }'
].join('\n')},outfile:out,bundle:true,format:'cjs',platform:'node',target:'node22',logLevel:'silent'})
const {Harness,assertNativeRequestContext,boundedOpenAiRequestBody,planCompressionBoundary,evaluateContextUsage,estimateContextTokens}=require(out)
function fixture(id,history,model='mock-8k',fail=false){
  const rows=history.map((m,i)=>({seq:i+1,event:m.role==='user'?{kind:'user-message',text:m.content}:{kind:'assistant-message',blocks:[{type:'text',text:m.content}]}}))
  const wire=[]
  const add=event=>rows.push({event,seq:rows.length+1})
  const h=Object.assign(new Harness(),{chatHistory:history.slice(),meta:{id},transcript:{read:()=>rows.slice(-1000),readAll:()=>rows},lastContextPressure:'normal',assistantText:'',systemMessage:()=>({role:'system',content:'fixture'}),effectiveModel:()=>model,emit:add,providerAdapterContext:()=>({}),modelAttempts:{discardPendingFailover(){}},applyChatUsage(){},consumeChatStream(){this.assistantText+='SYNTHETIC_REPLY'},
     async fetchWithRetry(_,init,signal,auth,consume){const body=JSON.parse(init.body);wire.push(body);if(fail&&!body.stream)throw Error('MOCK_SUMMARY_ERROR');return await consume({ok:true,json:async()=>({choices:[{message:{content:'SUMMARY'} }]})})}})
  return {h,rows,wire,add,run:async text=>{add({kind:'user-message',text});await h.runChatCompletion({text},new AbortController(),{})}}
}
const pairs=(count,chars)=>Array.from({length:count},(_,i)=>({role:i%2===0?'user':'assistant',content:String(i%10).repeat(chars)}))
const measure=f=>({attempts:f.wire.map(r=>r.stream?'chat':'summary'),preparedChatTokens:estimateContextTokens(f.wire.at(-1).messages),window:f.h.meta.contextWindowTokens,compressed:f.rows.some(e=>e.event.event==='context-compressed')})
async function probe(){
 const result={scope:'Extracted production compression and request assembly methods, simulated ledger, mock summary and network, actual durable pack in isolated temp, no Electron launch or external requests.'}
 const noOld=fixture('noOld',[])
 await noOld.run('A'.repeat(27000));result.noBoundary=measure(noOld)
 const fail=fixture('failure',pairs(28,1300),'mock-8k',true)
 await fail.run('B');result.summaryFailure=measure(fail)
 const huge=fixture('hugeTail',pairs(28,1300))
 await huge.run('C'.repeat(27000));result.afterCompression=measure(huge)
 const rest=fixture('restart',pairs(28,1300))
 await rest.run('LATEST')
 const before=measure(rest)
 const project=()=>{rest.h.rebuildChatHistory();return {messages:rest.h.chatHistory.length,summary:rest.h.chatHistory[0]?.content?.includes('SUMMARY'),latest:rest.h.chatHistory.at(-1)?.content.slice(0,20),tokens:estimateContextTokens(rest.h.chatHistory)}}
 const immediate=project()
 rest.add({kind:'assistant-message',blocks:[{type:'text',text:'SYNTHETIC_REPLY'}]})
 rest.add({kind:'turn-result',subtype:'success',isError:false})
 const afterReply=project()
 result.rebuild={before,immediate,afterReply}
 const marks=pairs(50,2500);marks[0].content+='TAIL_GOAL_MARK';marks[25].content='LATER_TODO_MARK'
 const marked=fixture('marks',marks)
 await marked.run('CURRENT')
 result.summaryInput={length:marked.wire[0].messages[1].content.length,tailOfFirstIncluded:JSON.stringify(marked.wire[0]).includes('TAIL_GOAL_MARK'),laterInOlderIncluded:JSON.stringify(marked.wire[0]).includes('LATER_TODO_MARK'),inPreparedChat:/(TAIL_GOAL_MARK|LATER_TODO_MARK)/.test(JSON.stringify(marked.wire[1]))}
 const capped=fixture('capped',pairs(26,1000),'plain-model')
 await capped.run('HELLO')
 const reqBody=boundedOpenAiRequestBody(JSON.stringify(capped.wire.at(-1)),'openai.chat-completions','https://fixture.invalid')
 const check=cap=>{try{assertNativeRequestContext(reqBody,cap);return 'accepted'}catch(e){return e.message}}
 result.capacity={...measure(capped),nativeGuardBytes:Buffer.byteLength(reqBody,'utf8'),maxOutput:JSON.parse(reqBody).max_tokens,declared32000:check(32000),undeclared:check()}
 result.thresholds=[6399,6400,7199,7200].map(usedTokens=>evaluateContextUsage({model:'mock-8k',usedTokens}).pressure)
 assert.deepEqual(result.thresholds,['normal','warning','warning','critical'])
 assert.equal(result.noBoundary.compressed,false);assert(result.noBoundary.preparedChatTokens>8000)
 assert.equal(result.summaryFailure.compressed,false);assert(result.summaryFailure.preparedChatTokens>8000)
 assert.equal(result.afterCompression.compressed,true);assert(result.afterCompression.preparedChatTokens>8000)
 assert.equal(result.rebuild.immediate.summary,true);assert.equal(result.rebuild.afterReply.summary,false)
 assert.equal(result.summaryInput.length,40000);assert.equal(result.summaryInput.tailOfFirstIncluded,false)
 assert.equal(result.summaryInput.laterInOlderIncluded,false);assert.equal(result.summaryInput.inPreparedChat,false)
 assert.notEqual(result.capacity.declared32000,'accepted');assert.equal(result.capacity.undeclared,'accepted')
 console.log(JSON.stringify(result,null,2))
}
probe().catch(e=>{console.error(e);process.exitCode=1})

