import './styles.css'
import {useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {EGButton,EGTextarea} from './design-system'
import {Plus,FileText,ShieldCheck,ChevronDown,Mic} from 'lucide-react'
import ComposerAction from './components/composer/ComposerAction'
import ComposerMenu from './components/composer/ComposerMenu'
import './components/composer/desktop-composer.css'
import './components/voice-draft-input.css'
import SessionContextMenu from './components/SessionContextMenu'
import CommandPalette from './components/CommandPalette'
import TaskRecoveryModal from './components/TaskRecoveryModal'
import {useAutosizeTextarea} from './components/useAutosizeTextarea'
function Test(){
 const [layer,set]=useState('')
 window.layer=set
 const t=useRef(null),[value,update]=useState('')
 useAutosizeTextarea(t,value)
 return <div className="chat" style={{width:'100%',height:'100%',justifyContent:'space-between'}}>
 <div><button id="launch" onClick={()=>set('menu')}>菜单</button><button id="palette" onClick={()=>set('palette')}>搜索</button><button id="drawer" onClick={()=>set('drawer')}>恢复中心</button></div>
 {layer==='menu'&&<SessionContextMenu x={355} y={515} trigger={document.getElementById('launch')} onClose={()=>set('')} label="会话" items={['打开','重命名','删除'].map((label,i)=>({key:String(i),label,danger:i===2,onClick(){window.chosen=i}}))}/>}
 {layer==='palette'&&<CommandPalette/>}
 {layer==='drawer'&&<TaskRecoveryModal/>}
 <div className="composer"><div className="composer-row"><EGTextarea className="composer-input" ref={t} rows={1} value={value} onChange={e=>update(e.target.value)} placeholder="让 Agent 做点什么…(Enter 发送,Shift+Enter 换行)" />
 <div className="composer-controls composer-toolbar">
 <EGButton variant="ghost" className="composer-attach" icon={<Plus size={18}/>} />
 <ComposerMenu className="composer-permission-menu" label="权限" trigger={<><ShieldCheck size={16}/><span>权限</span></>}><div className="composer-permission-popover"><button id="allowtest">示例</button></div></ComposerMenu>
 <ComposerMenu className="composer-context-menu" label="外发上下文" trigger={<><FileText size={16}/><span>上下文</span></>}><div className="composer-context-popover">上下文</div></ComposerMenu>
 <button className="composer-model-trigger"><span>厂商内自动</span><ChevronDown size={14}/></button>
 <div className="voice-draft-input"><button className="btn btn-ghost btn-icon-sm"><Mic size={16}/></button><section className="voice-draft-panel" hidden>语音测试</section></div>
 <ComposerAction surface="composer" action="stop" onClick={()=>{}}/>
 {!!value&&<ComposerAction surface="composer" action="save" onClick={()=>{}}/>}</div></div></div></div>
}
createRoot(document.getElementById('root')).render(<Test/>)

