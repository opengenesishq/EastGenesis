
'use strict'
// Usage from workspace root: node <path>/capacity.cjs [new output file]
// Pure module test, no customer profiles or remote access.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const req=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const runner=req('tsx/cjs/api')
const files=['src/main/agent/context-compressor.ts','src/main/model/native-output-limit.ts','src/main/model/native-request-cost.ts','src/main/model/configured-model-profile.ts','src/main/openaiEngine.ts']
const hashes=Object.fromEntries(files.map(p=>[p,crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')]))
const [{inferContextWindowTokens,evaluateContextUsage,estimateContextTokens},{boundedOpenAiRequestBody},{assertNativeRequestContext},{applyConfiguredModelProfile}]=files.slice(0,4).map(p=>runner.require(path.resolve(p),__filename))
delete process.env.CAOGEN_CONTEXT_WINDOW_TOKENS
const model='sample-language-model'
const declared=applyConfiguredModelProfile({contextWindowTokens:100000,tags:[]},{model,contextWindow:32768})
const usedTokens=30000
const evaluate=(size)=>evaluateContextUsage({usedTokens,model,...(size?{contextWindowTokens:size}:{})})
const actual=evaluate(),configured=evaluate(declared.contextWindowTokens)
const messages=[{role:'user',content:'示例'.repeat(5000)}]
const prepared=boundedOpenAiRequestBody(JSON.stringify({model,messages}),'openai.chat-completions','https://example.invalid/')
const bytes=Buffer.byteLength(prepared,'utf8')
let error=null
try{assertNativeRequestContext(prepared,declared.contextWindowTokens)}catch(e){error={code:e.code,message:e.message}}
const result={scope:'Pure calculations from project modules, no request or actual tokenizer. Synthetic model. No window override.',hashes,model,declaredWindow:declared.contextWindowTokens,derivedWindow:inferContextWindowTokens(model),defaultPressure:actual,pressureWithExplicitWindow:configured,requestComparison:{sourceChars:messages[0].content.length,estimatedTokens:estimateContextTokens(messages),maxOutput:JSON.parse(prepared).max_tokens,bytes,error}}
console.log(JSON.stringify(result,null,2))
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2)+'\n',{flag:'wx'})

