import './src/main/app-runtime-paths'
import { app } from 'electron'
import { randomUUID,createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { loadProviderProfileStore, issueProviderCredentialLease } from './src/main/providers'
import { fetchWithProviderCredentialLease } from './src/main/providerRuntimeAuth'
import { resolveProviderRuntimeTarget } from './src/main/provider/providerRuntimeTarget'
import { spawnSync } from 'node:child_process'
const base='https://ciyuan2api.com', folder=process.env.EG_RECORDS, dir=process.env.EG_ART
const deadline=Date.parse('2026-12-29T11:09:00Z'), limit=10
const target=process.argv.at(-1)
const name = target==='poster' ? 'poster' : 'shot'
const subject='A pelican riding a bicycle. Take it as far as it can possibly go.'
const spec = name==='poster' ? {
  model:'gpt-image-2',prompt:subject+' Create a finished horizontal fine-art travel print, edge to edge. A magnificent white pelican with dramatic long apricot bill and golden throat pouch, expressive dark eye, windblown vermilion silk scarf and tiny blue cycling cap, balanced in profile pedaling a beautiful turquoise randonneur bicycle along a high coastal road at sunset. Its two orange webbed feet sit on opposite pedals, one wing resting on the curved handlebars, scarf streaming left. Both perfect spoked wheels are entirely visible, separate, grounded. Rider dominates foreground, riding right. A radiant pale sun overhead, glittering sea with a ribbon of golden light, distant headlands, tiny red and cream lighthouse and sailboat, dark indigo maritime pines framing the near edge, a scattering of wild poppies. Sophisticated midcentury gouache and silkscreen with crisply cut shadows, layered luminous coastal atmosphere and subtle tooth of paper. Tender, witty, kinetic, cinematic. No words, lettering, typography, borders or logos.',size:'1536x1024', n:1, response_format:'b64_json'
} : {model:'gpt-6.2-sol',input:subject+'\nCreate a short shot plan for an original 12-second seamless coastal sunset cycling animation. In English, at most 130 words, describe a small visual story with a surprising payoff. Preserve leg, wheel and pedal mechanics. No tools or external data.',max_output_tokens:1100,store:false}
const file=path.join(folder,name+'.json'), lock=path.join(folder,'request.lock')
const write=()=>fs.writeFileSync(file,JSON.stringify(r,null,2))
const r={name,model:spec.model,started:new Date().toISOString(),deadline:new Date(deadline).toISOString(),budgetUsd:limit,bodySha256:createHash('sha256').update(JSON.stringify(spec)).digest('hex'),sent:false,stage:'preflight'}
const guard=(v)=>{if(!v)throw Error('preflight')}
const raw=async path=>{const res=await fetch(base+path,{redirect:'error',signal:AbortSignal.timeout(15000)});guard(res.ok);return res.json()}
async function run(){
  guard(['shot','poster'].includes(target)&&Date.now()<deadline&& !fs.existsSync(file))
  const pricing=await raw('/api/pricing'), info=await raw('/api/status')
  const price=pricing.data.find(m=>m.model_name===spec.model)
  const rates=price.enable_groups.map(g=>Number(pricing.group_ratio[g]))
  const rate=Math.max(1,...rates)
  guard(info.data.quota_display_type==='USD'&&info.data.quota_per_unit===500000&&rates.length>0&&rate<=8)
  const unit=info.data.quota_per_unit
  const ceiling=name==='poster'? 2:6
  if(name==='poster') guard(price.quota_type===1&&price.model_price>0&&price.model_price*rate*2<=ceiling)
  else guard(price.quota_type===0 && price.model_ratio>0 && price.completion_ratio>0 && (8192+spec.max_output_tokens*price.completion_ratio)*price.model_ratio*rate/unit<ceiling && Buffer.byteLength(JSON.stringify(spec))<1024)
  r.price={quotaType:price.quota_type,modelRatio:price.model_ratio,outputRatio:price.completion_ratio,perCall:price.model_price,unit,maxGroupRatio:rate}
  const other=fs.readdirSync(folder).filter(f=>/^(poster|shot)\.json$/.test(f)).map(f=>JSON.parse(fs.readFileSync(path.join(folder,f),'utf8')))
  const high=other.reduce((n,p)=>n+(p.sent?Math.max(p.reservedUsd,p.usage?.maxRateEstimateUsd??0,p.name==='shot'?6:2):0),0)+ceiling
  guard(high<=limit)
  r.stage='connection'
  const found=loadProviderProfileStore().filter(p=>p.name==='CiYuan2API'&&p.engine==='openai'&&p.models.includes(spec.model))
  r.stage='lookup'
  guard(found.length===1)
  r.stage='endpoint'
  const p=found[0],resolved=resolveProviderRuntimeTarget(p,{appId:'openai',model:spec.model})
  guard([base,base+'/v1'].includes(resolved.baseUrl.replace(/\/+$/,''))&&[base,base+'/v1'].includes(p.baseUrl.replace(/\/+$/,''))&&!p.customHeaders?.trim()&&!resolved.accountId)
  const scope={sessionId:'pelican-only',projectId:'isolated-pelican',providerId:p.id,operationId:randomUUID()}
  r.stage='lease'
  const selection=issueProviderCredentialLease(p,scope)
  if(!selection.available||!selection.lease) console.log('Safe stop route',selection.available,selection.blockedReason?.replace(/[a-zA-Z0-9]{7,}/g,'*').slice(0,65))
  guard(selection.available&&selection.lease)
  r.stage='cutoff'
  guard(process.env.EG_LIMIT==='10USD-24H-PELICAN' && Date.now()+240000<deadline)
  r.reservedUsd=ceiling;r.reservedTotalUsd=high;r.stage='submit';r.sent=true
  fs.writeFileSync(file,JSON.stringify(r,null,2),{flag:'wx'})
  const res=await fetchWithProviderCredentialLease({provider:p,lease:selection.lease,scope,url:base+(name==='poster'?'/v1/images/generations':'/v1/responses'),init:{body:JSON.stringify(spec),method:'POST',headers:{'content-type':'application/json','accept':'application/json'},redirect:'error',signal:AbortSignal.timeout(220000)}})
  r.status=res.status;r.stage='read';write()
  const data=await res.json()
  if(!res.ok) {
    r.stage='rejected'
    r.errorClass=['model_not_found','insufficient_quota','rate_limit_exceeded','invalid_request_error','invalid_api_key','no_available_channel','upstream_error'].find(s=>s===data.error?.code||s===data.error?.type)??'other'
    write();return
  }
  if(name==='poster'){
    const img=data.data?.[0]?.b64_json??data.data?.[0]?.base64
    guard(img&&data.data.length===1&&img.length<60000000)
    const raw=Buffer.from(img,'base64')
    guard(raw.length>20000)
    const ext=raw.toString('hex',0,4)==='89504e47'?'png':raw.toString('hex',0,2)==='ffd8'?'jpg':''
    guard(ext)
    const out=path.join(dir,'The-Last-Ferry.'+ext)
    guard(!fs.existsSync(out))
    const py=spawnSync(process.env.EG_PY,['-IS','-c',"import sys,runpy,json,pathlib,types;module=runpy.run_path(sys.argv[1]);module['save_image'](json.loads(sys.stdin.read()),types.SimpleNamespace(output=pathlib.Path(sys.argv[2])))",process.env.EG_SAVE,out],{input:JSON.stringify({data:[{b64_json:img}]}),windowsHide:true,timeout:20000})
    if(py.status!==0&&!fs.existsSync(out)) fs.writeFileSync(out,raw,{flag:'wx'})
    r.artSha256=createHash('sha256').update(fs.readFileSync(out)).digest('hex')
    guard(r.artSha256===createHash('sha256').update(raw).digest('hex'))
    r.savedWithSkill=py.status===0
  }else{
    const story=(data.output??[]).filter(v=>v.type==='message').flatMap(v=>v.content).filter(v=>v.type==='output_text').map(v=>v.text).join('\n')
    guard(data.status==='completed'&&story&&story.length<6000&&!/sk-|bearer|https?:/i.test(story))
    fs.writeFileSync(path.join(folder,'shot.txt'),story,{flag:'wx'})
    const inN=data.usage?.input_tokens,outN=data.usage?.output_tokens
    if(Number.isInteger(inN)&&Number.isInteger(outN))r.usage={input:inN,output:outN,maxRateEstimateUsd:(inN+outN*price.completion_ratio)*price.model_ratio*rate/unit}
  }
  r.stage='complete';r.finished=new Date().toISOString();write()
}
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-background-networking')
app.whenReady().then(async()=>{
  try{fs.mkdirSync(lock)}catch{app.exit(2);return}
  try{await run()}catch(e){if(r.sent){r.failure='interrupted';write()}console.log('Safe stop',r.stage,e.name,e.cause?.code||'')}
  finally{fs.rmdirSync(lock)}
  console.log('Result',r.stage,r.status||0)
  app.exit(r.stage==='complete'?0:1)
})
