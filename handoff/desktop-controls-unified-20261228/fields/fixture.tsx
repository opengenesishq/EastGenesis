import React, {createRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/design-system/components.css'
import { EGCheck, EGRadio, EGInput, EGSelect, EGSwitch, EGTextarea } from './src/renderer/src/design-system/components/Fields'
import { EGField } from './src/renderer/src/design-system/components/Molecules'
import { EGButton } from './src/renderer/src/design-system/components/Button'
import { EGActionIcon } from './src/renderer/src/design-system/components/ActionIcon'
import { Search } from 'lucide-react'

// 仅设置离线表单的容器布局和说明文字，不在夹具里给任何被测控件加外观规则。
const host = [
  'html,body,#root{height:auto;overflow:visible;margin:0}',
  '.form-preview{min-height:100vh;padding:20px 26px;background:var(--eg-bg-card);color:var(--eg-text);font:13px/1.5 var(--eg-font-sans)}',
  '.form-preview h1{margin:0;font-size:18px;font-weight:600}',
  '.heading,.item{display:flex;align-items:center;justify-content:space-between;gap:14px;min-width:0}',
  '.heading{padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid var(--eg-border)}',
  '.heading>span,.help{font-size:12px;color:var(--eg-text-dim)}',
  '.sample-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:16px 24px}',
  '.stack,.sample-grid>.cell{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;min-width:0}',
  '.row-choices{display:flex;align-items:center;flex-wrap:wrap;gap:10px 16px;min-width:0}',
  '.item{min-height:32px;border-bottom:1px solid var(--eg-border-soft);padding-block:2px 8px}',
  '.choice{display:inline-flex;align-items:center;gap:8px;min-height:28px}',
  '.details{margin-top:18px;padding-top:16px;border-top:1px solid var(--eg-border);display:grid;gap:14px}',
  '.probe{border:0;display:grid;grid-template-columns:1fr;gap:14px;margin:0;padding:0;min-width:0}',
  '@media(max-width:570px){.sample-grid{grid-template-columns:minmax(0,1fr)}.heading{align-items:start;flex-direction:column;gap:4px}.form-preview{padding:16px}}'
].join('\n')
const root = createRoot(document.getElementById('root'))
const refs = {}
const reference = (name) => (refs[name] ??= createRef())
const send = (key, value) => window.trace.push([key, value, typeof value])
const native = e => window.trace.push([e.currentTarget.id, e.currentTarget.value, e.type, e.target===e.currentTarget])
function Preview({ lang, theme, density, current }) {
  const zh = lang === 'zh'
  const [enabled,setEnabled] = useState(true)
  const [number,setNumber] = useState(0)
  const [choice,setChoice] = useState('a')
  const [extra,setExtra] = useState('auto')
  const t = (a,b) => zh ? a : b
  return <div className="form-preview" data-theme={theme} data-density={density}>
    <style>{host}</style>
    <form id="testForm" onSubmit={e=>{e.preventDefault();window.attempts.push('unexpected submit')}}>
      <div id="surface">
        <header className="heading"><h1>{t('任务偏好','Task preferences')}</h1>
          <span>{theme==='dark' ? t('深色','Dark') : t('浅色','Light')} · {density==='compact'?t('紧凑','Compact'):t('舒适','Comfortable')}</span>
        </header>
        <div className="sample-grid">
          <div className="stack">
            <EGField label={t('任务名称','Task name')}>
              <EGInput id="name" ref={reference('name')} name="name" prefix={<Search size={14}/>}
                defaultValue={t('整理上周工作记录','Review work notes')}
                suffix={<EGButton id="suffix" variant="text" size="sm" aria-label={t('更多选项','More options')}
                  icon={<EGActionIcon name="more"/>} onClick={()=>send('suffix',true)}/>} />
            </EGField>
            <EGField label={t('默认标签','Default tag')}>
              <EGInput id="bare" ref={reference('bare')} bare name="bare" className="input" defaultValue={t('工作','Work')} />
            </EGField>
            <EGField label={t('更新频率','Refresh interval')}>
              <EGSelect<number> id="number" name="number" value={number} placeholder={t('请选择','Choose')}
                {...(current?{selectRef:reference('number')}:{})}
                options={[{value:0,label:t('手动','Manual')},{value:1,label:t('暂不可用','Unavailable'),disabled:true},
                  {value:2,label:t('每两小时','Every two hours')}]}
                onChange={v=>{setNumber(v);send('number',v)}} />
            </EGField>
            <EGField label={t('语言','Language')}>
              <EGSelect native id="native" name="native" className="select" selectRef={reference('native')}
                defaultValue="local" onChange={native}>
                <optgroup label={t('界面语言','Interface language')}>
                  <option value="local">{t('跟随系统','System language')}</option>
                  <option value="skip" disabled>{t('暂不可用','Unavailable')}</option>
                  <option value="custom">{t('简体中文','English')}</option>
                </optgroup>
              </EGSelect>
            </EGField>
            <EGField label={t('任务说明','Instructions')}>
              <EGTextarea id="notes" ref={reference('notes')} name="notes" rows={2} defaultValue={t('完成后列出待确认的事项。','List open items when finished.')} />
            </EGField>
          </div>
          <div className="stack">
            <label className="item"><span>{t('任务通知','Task notifications')}</span>
              <EGSwitch id="mainSwitch" ref={reference('mainSwitch')} name="mainSwitch" checked={enabled}
                onChange={v=>{setEnabled(v);send('main',v)}} /></label>
            <label className="item"><span>{t('通知声音','Play a sound')}</span>
              <EGSwitch id="sound" name="sound" defaultChecked={false} disabled={!enabled} onChange={v=>send('sound',v)}/></label>
            <label className="item"><span>{t('系统管理','Managed by system')}</span>
              <EGSwitch id="locked" defaultChecked disabled onChange={v=>send('locked',v)}/></label>
            <div className="row-choices">
              <EGCheck ref={reference('check')} id="check" name="check" defaultChecked label={t('任务完成','Completed')} />
              <label className="choice"><EGCheck bare ref={reference('bareCheck')} id="bareCheck" name="bareCheck"/><span>{t('任务失败','Failed')}</span></label>
            </div>
            <div className="row-choices">
              <EGRadio name="scope" ref={reference('radio')} id="radio" label={t('当前项目','This project')} value="a" checked={choice==='a'} onChange={e=>setChoice(e.target.value)} />
              <label className="choice"><EGRadio bare name="scope" ref={reference('bareRadio')} id="bareRadio" value="b" checked={choice==='b'} onChange={e=>setChoice(e.target.value)}/><span>{t('所有项目','All projects')}</span></label>
            </div>
            <EGField label={t('仅供查看','Read only')}><EGInput id="readonly" name="readonly" readOnly defaultValue="EastGenesis"/></EGField>
            <EGField label={t('接收地址','Destination')} required error hint={t('请补全接收地址','Enter a destination')}>
              <EGInput id="invalid" name="invalid" placeholder={t('必填','Required')}/>
            </EGField>
          </div>
        </div>
      </div>
      <section className="details">
        <div className="sample-grid">
          <div className="stack">
            <EGSelect id="placeholder" aria-label="Required selection" placeholder="Choose" required options={[{value:'ok',label:'Ready'}]} onChange={v=>send('placeholder',v)} />
            <EGSelect id="empty" aria-label="Empty business option" placeholder="Hint" value={extra}
              options={[{value:'auto',label:'Automatic'},{value:'',label:'No preference'}]} onChange={v=>{setExtra(v);send('empty',v)}}/>
            <EGSelect native id="sizeOne" size={1} aria-label="Single row"><option>One</option></EGSelect>
            <EGSelect native id="multi" multiple size={3} aria-label="Multi select" defaultValue={['a','c']}>
              <option value="a">First</option><option value="b" disabled>Second</option><option value="c">Third</option>
            </EGSelect>
            <EGTextarea id="code" code aria-label="Code" defaultValue="const x = 1" readOnly/>
            <EGInput id="hidden" type="hidden" name="hidden" defaultValue="demo"/>
          </div>
          <div className="stack">
            <fieldset className="probe" id="linked" disabled={!enabled}>
              <EGInput id="childInput" name="childInput" aria-label="Child input" />
              <EGSelect id="childSelect" aria-label="Child select" options={[{value:1,label:'One'}]} />
              <EGTextarea id="childArea" aria-label="Child area" rows={2} />
              <EGSwitch id="childSwitch" aria-label="Child switch" inputClassName="routine-panel-switch-input" defaultChecked onChange={v=>send('child',v)}/>
              <EGCheck id="childCheck" name="childCheck" label="Child checkbox"/>
              <EGRadio id="childRadio" name="childChoice" label="Child radio" />
            </fieldset>
            <EGTextarea id="invalidArea" aria-label="Error message" {...(current?{error:true}:{'aria-invalid':true})}/>
            <EGSelect native id="invalidNative" aria-label="Invalid selection" {...(current?{error:true}:{'aria-invalid':true})}><option>Invalid</option></EGSelect>
          </div>
        </div>
      </section>
    </form>
  </div>
}
window.mount=(mode,current)=>{
  Object.assign(window,{trace:[],refs,attempts:[]})
  document.documentElement.lang=mode.lang
  document.documentElement.dataset.theme=mode.theme==='light'?'dark':'light'
  document.documentElement.dataset.density=mode.density==='compact'?'comfortable':'compact'
  root.render(<Preview key={JSON.stringify(mode)} {...mode} current={current} />)
}

