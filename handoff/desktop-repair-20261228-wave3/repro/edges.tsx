import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import {EGApproval,EGButton,EGField,EGInput,EGSwitch,EGCheck,EGRadio} from './src/renderer/src/design-system'
import PermissionBar from './src/renderer/src/components/PermissionBar'
const clicks=window.clickLedger={}
function hit(key){clicks[key]=(clicks[key]||0)+1}
const opts={toolName:'写入说明 · 演示',objects:[{label:'目标',value:'示例/说明.md'}]}
const submit=(key)=>({id:'allow-now',label:'仅本次允许',onClick:()=>hit(key)})
function Switching({name,withId=true}){
 const [item,change]=useState('A')
 const [a,answer]=useState('pending')
 return <section id={name}>
  <EGApproval {...opts} toolName={item} requestId={withId?item:undefined} status={item==='A'?a:'pending'} decisions={[submit(name+item),{id:'reject',label:'拒绝',onClick:()=>hit(name+'Reject')}]} onDiff={()=>hit(name+'Diff')}/>
  <button type="button" data-swap onClick={()=>change(x=>x==='A'?'B':'A')}>切换请求</button>
  <button type="button" data-settle onClick={()=>answer('approved')}>完成 A（模拟调用方按 ID 回写）</button>
 </section>
}
function Example(){
 const verify={id:'verify',label:'核对',onClick:()=>hit('verifyDefault')}
 const status=['approved','rejected','expired','failed']
 return <main style={{padding:16,display:'grid',gap:14}}>
  <h2>隔离验证 · 仅记录本地事件</h2>
  <section style={{display:'flex',gap:8}}>
   {Object.entries({yes:true,text:'true',no:false,noText:'false'}).map(([name,value])=>
    <EGButton key={name} id={'aria-'+name} aria-disabled={value} onClick={()=>hit(name)}>{name}</EGButton>)}
  </section>
  <div id="states" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12}}>
   {status.map(s=><EGApproval {...opts} id={'mix-'+s} key={s} status={s} requestId={s} onDiff={()=>hit(s+'Diff')} decisions={[submit(s+'Send'),{id:'reject',label:'拒绝',onClick:()=>hit(s+'Reject')}]}/>)}
   <EGApproval {...opts} id="bad-verify" status="failed" decisions={[verify]}/>
   <EGApproval {...opts} id="good-verify" status="failed" decisions={[{...verify,submit:false,onClick:()=>hit('verifyExplicit')}]}/>
   <EGApproval {...opts} id="pending-verify" decisions={[verify,submit('afterVerify')]}/>
   <EGApproval {...opts} id="pending-explicit" decisions={[{...verify,submit:false,onClick:()=>hit('explicit')},submit('afterExplicit')]}/>
   <Switching name="swapped"/><Switching name="stale"/>
   <Switching name="noid" withId={false}/>
  </div>
  <section id="field">
   <EGField label="默认编号" hint="请检查"><EGInput required /></EGField>
   <EGField label="现有说明" controlId="child"><EGInput aria-invalid="true" aria-describedby="external" /></EGField>
   <span id="external">现有说明</span>
  </section>
  <div style={{display:'flex',gap:16,padding:8}} id="sets">
   <EGSwitch aria-label="仅查看" defaultChecked disabled />
   <EGCheck label="切换" defaultChecked />
   <EGRadio label="演示单选" checked={true} onClick={()=>hit('radio')} />
  </div>
  <div id="permission"><h2>产品审批条 · 本地模拟状态</h2>
   {['caogen-desktop-shell','task-window-main'].map((n)=><div key={n} style={{width:740,height:'auto',display:'block',marginTop:12}} className={n}>
    <PermissionBar sessionId="demo" requests={[{requestId:'local-example',toolName:'write_file',input:{path:'示例/说明.md'},decisionReason:'将覆盖示例文件（无执行通路）',toolGrantScope:'仅限示例/说明.md'}]}/>
   </div>)}
  </div>
 </main>
}
createRoot(document.getElementById('root')).render(<Example/>)
