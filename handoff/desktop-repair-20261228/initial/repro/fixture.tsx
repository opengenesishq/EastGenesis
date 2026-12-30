import React,{useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/design-system/components.css'
import {EGButton,EGField,EGCheck,EGRadio,EGInput,EGTextarea,EGSelect,EGSwitch,EGNotice,EGCard,EGBadge,EGTag,EGApproval,EGContextBar,EGModal} from './src/renderer/src/design-system'
// Callback omission is a supported R4 input. Runtime type conflicts exercise JS integration outside TS.
const events=window.fixtureEvents={once:0,submits:0,disabled:0,loading:0,aria:0,normal:0,nums:[],uc:[],dc:[],cc:[],named:0,diffRuns:0,duplicate:0,diffPermit:0,keyRuns:0,slow:0,other:0,failed:0,afterRecheck:0}
const once=()=>{events.once++}
const matrix=['primary','secondary','ghost','text','danger','approve','warn','gold']
const decisions=[{id:'allow-now',label:'仅本次允许',onClick:once}]
const shared={toolName:'覆盖文件 · 仅演示',objects:[{label:'对象',value:'示例/周报.md'}]}
function Panel(){
  const [n,setN]=useState(1),[toggle,setToggle]=useState(false)
  const [modal,set]=useState(''),[inner,open]=useState(false)
  const [failure,fail]=useState('pending')
  const [next,setNext]=useState(false)
  const reset=()=>{set('');open(false)}
  return <div style={{padding:20}} id="test">
   <h2>审批展示核对 · 合成数据</h2>
   <p>测试仅记录本地回调，不连接项目或申请真实权限。</p>
   <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
    <div><h3>传入值 A　未提供风险来源与等级</h3>
     <EGApproval id="missing" {...shared}/></div>
    <div><h3>传入值 B　高风险（high）</h3>
     <EGApproval id="high" {...shared} risk={{level:'high',source:'内部演示',text:'覆盖已有内容'}} decisions={decisions}/></div>
    <div><h3>传入值 C　低风险（low）</h3>
     <EGApproval id="low" {...shared} risk={{level:'low',source:'内部演示',text:'受控的本地写入'}} decisions={decisions}/></div>
    <div><h3>传入值 D　已过期（expired）</h3>
     <EGApproval id="expired" {...shared} status="expired" decisions={decisions}/></div>
   </div>
   <details id="extra" open><summary>额外审批状态</summary>
    <EGApproval id="noaction" {...shared} decisions={[]}/>
    <EGApproval id="readonly" {...shared} readOnly decisions={decisions}/>
    <EGApproval id="failed" {...shared} status="failed" decisions={decisions}/>
    <EGApproval id="done" {...shared} status="approved" decisions={decisions}/>
    <EGApproval id="rejected" {...shared} status="rejected" decisions={decisions}/>
    <EGApproval id="noCallback" {...shared} decisions={[{id:'allow-now',label:'缺少回调的输入'}]}/>
    <EGApproval id="onDiff" {...shared} onDiff={()=>events.named++}/>
    <EGApproval id="blank" {...shared} risk={{source:'   ',level:'high'}}/>
    <EGApproval id="empty" {...shared} risk={{source:'',level:'low',text:'内容应隐去'}}/>
    <EGApproval id="med" {...shared} risk={{source:'内部演示',level:'medium'}}/>
    <EGApproval id="unknown" {...shared} risk={{source:'内部演示',level:'unknown'}}/>
    <EGApproval id="namedNoLevel" {...shared} risk={{source:'内部演示'}}/>
    <EGApproval id="dedup" {...shared} onDiff={()=>events.diffRuns++} decisions={[
     {id:'view-diff', label:'第二个差异',onClick:()=>events.duplicate++},
     {id:'allow-now',label:'允许',onClick:()=>events.diffPermit++}
    ]}/>
    <EGApproval id="key-repeat" {...shared} decisions={[{id:'allow-now',label:'键盘确认',onClick:()=>events.keyRuns++}]}/>
    <EGApproval id="delayed" {...shared} decisions={[
      {id:'allow-now',label:'等待中的演示',onClick:()=>events.slow++},
      {id:'reject',label:'拒绝',onClick:()=>events.other++}
    ]}/>
    <EGApproval id="failure" {...shared} status={failure} decisions={[{id:'allow-now',label:'失败后状态复查',onClick:()=>{events.failed++;fail('failed')}}]}/>
    <button id="refresh" type="button" onClick={()=>fail('pending')}>模拟调用方复查后确认仍待处理</button>
    <EGApproval id="next" toolName={next?'请求 B':'请求 A'} objects={[{label:'对象',value:next?'B.md':'A.md'}]} decisions={[{id:'allow-now',label:'确认',onClick:()=>events.afterRecheck++}]}/>
    <button id="swap" type="button" onClick={()=>setNext(true)}>模拟改变请求</button>
   </details>
   <h2 id="matrixTitle">按钮组合 · 基础状态</h2>
   <div id="matrix" style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:10}}>
    {matrix.flatMap(k=>['sm','md','lg'].map(sz=><EGButton key={k+sz} data-variant={k} data-size={sz} size={sz} variant={k} onClick={()=>events.normal++}>{k} {sz}</EGButton>))}
   </div>
   <div id="special" style={{marginBlock:20,display:'flex',gap:10,flexWrap:'wrap'}}>
    <EGButton id="passed" className="qa-btn" ref={el=>{window.refBtn=el}} variant="primary" type="reset" aria-label="测试按钮">属性</EGButton>
    <EGButton id="locked" disabled onClick={()=>events.disabled++}>已禁用</EGButton>
    <EGButton id="waiting" loading onClick={()=>events.loading++}>等待</EGButton>
    <EGButton id="aria" aria-disabled="true" onClick={()=>events.aria++}>语义禁用</EGButton>
    <EGButton id="plainControl">默认操作</EGButton>
    <EGButton id="icontext" icon={<b>+</b>}>添加新任务</EGButton>
    <EGButton id="icononly" size="lg" icon={<b>✦</b>} aria-label="收藏"/>
    <EGButton id="wide" block variant="secondary">横向铺开</EGButton>
    <div style={{width:200}} id="longControl"><EGButton id="long" variant="secondary" block>一段用于中文本地化布局验收的长按钮文字需要完整阅读</EGButton></div>
   </div>
   <section style={{display:'grid',gap:12,maxWidth:550}}>
    <EGField className="qa-field" label="输入" required error hint="示例错误" controlId="f">
     <EGInput id="f" className="qa-input" prefix="前" suffix="后" error defaultValue="正文"/>
    </EGField>
    <EGField label="无显式标识" hint="真实提示"><EGInput id="childid" aria-describedby="otherhint"/></EGField>
    <span id="otherhint">外部说明</span>
    <EGField label="纯分组" required error hint="需要选择" controlId="groupTest"><div>
      <EGRadio id="firstItem" name="pick" label="第一项"/><EGRadio name="pick" label="第二项"/>
    </div></EGField>
    <EGField label="仅子项设置必填" controlId="childRequired"><EGInput required /></EGField>
    <EGField label="输入组合" controlId="sampleIme"><EGInput /></EGField>
    <EGInput id="manual" required aria-required="true" aria-describedby="msg" aria-invalid="true"/><span id="msg">手动传入说明</span>
    <EGInput id="disabledInput" disabled/><EGInput id="readonlyInput" readOnly/>
    <EGTextarea className="qa-area" id="area"/>
    <EGCard className="qa-card" title="卡片"><EGBadge className="qa-badge">徽标</EGBadge><EGTag className="qa-tag">标签</EGTag></EGCard>
    <EGNotice className="qa-notice" variant="info">仅示例</EGNotice>
    <div style={{display:'flex',gap:10}}>
      <EGSwitch id="uc" className="qa-switch" onChange={x=>events.uc.push(x)}/>
      <EGSwitch id="dc" defaultChecked onChange={x=>events.dc.push(x)}/>
      <EGSwitch id="cc" checked={toggle} onChange={x=>{events.cc.push(x);setToggle(x)}}/>
      <EGSwitch id="blocked" disabled/>
    </div>
    <EGSelect<number> id="num" options={[{value:1,label:'一'},{value:2,label:'二'}]} value={n} onChange={x=>{events.nums.push([x,typeof x]);setN(x)}}/>
    <EGCheck id="check" label="选中"/>
    <EGRadio id="ra" name="group" label="甲" defaultChecked/>
    <EGRadio id="rb" name="group" label="乙"/>
    <EGRadio id="overrideRadio" type="text" label="单选运行时覆写"/>
    <EGCheck id="overrideType" type="text" label="指定了冲突类型"/>
    <EGContextBar id="crit" className="qa-context" used={1000} max={10000} level="crit"/>
    <EGContextBar id="c69" used={69000} max={100000}/>
    <EGContextBar id="c70" used={70000} max={100000}/>
    <EGContextBar id="c90" used={90000} max={100000}/>
    <EGContextBar id="c0" used={10000} max={0}/>
   </section>
   <form onSubmit={e=>{e.preventDefault();events.submits++}} style={{padding:'20px 0'}}>
    <EGButton variant="secondary" id="first" onClick={()=>set('short')}>单层示例</EGButton>
    <EGButton variant="secondary" id="tall" onClick={()=>set('long')}>长内容示例</EGButton>
    <EGModal open={!!modal} title="外层示例" onClose={reset} onCloseOnOverlayClick={false} footer={<EGButton id="confirm" onClick={reset}>返回</EGButton>}>
      {modal==='long'?Array.from({length:36},(_,i)=><p key={i}>第 {i+1} 行示例内容</p>):<EGButton id="second" onClick={()=>open(true)}>打开第二层</EGButton>}
    </EGModal>
    <EGModal open={inner} title="上层示例" onClose={()=>open(false)}>仅演示</EGModal>
   </form>
  </div>
}
createRoot(document.getElementById('root')).render(<Panel/>)
