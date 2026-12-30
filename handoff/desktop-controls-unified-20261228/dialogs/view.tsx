import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import { useStore } from './src/renderer/src/store'
import { EGButton, EGModal } from './src/renderer/src/design-system'
import CommandPalette from './src/renderer/src/components/CommandPalette'
import RoutineEditor from './src/renderer/src/components/RoutineEditor'
import RewindPanel from './src/renderer/src/components/RewindPanel'
import TaskRecoveryModal from './src/renderer/src/components/TaskRecoveryModal'

const root = createRoot(document.querySelector('#root'))
window.actions = []
window.forbidden = []
const stop = () => {window.forbidden.push('blocked invocation');throw Error('No real side effects in this fixture')}
const empty = async () => []
window.agentDesk = new Proxy({listEngines:empty,listRoutineTemplates:empty,listProjectGoals:empty},{get:(obj,k)=>obj[k]??stop})

function Modal({close,zh,long,staticOverlay}) {
  const [nested,setNested] = useState(false)
  return <EGModal open title={zh?'查看变更':'Review changes'} onClose={close} onCloseOnOverlayClick={!staticOverlay}
      footer={<><EGButton variant="ghost" id="return" onClick={close}>{zh?'取消':'Cancel'}</EGButton>
              <EGButton variant="primary" id="confirm" onClick={stop}>{zh?'确认':'Confirm'}</EGButton></>}>
    <p>{zh?'项目修订记录':'Revision history'}</p>
    <EGButton id="nested" onClick={()=>setNested(true)}>{zh?'查看说明':'Details'}</EGButton>
    {long&&Array.from({length:30},(_,i)=><p key={i}>docs/reference/{'component-'.repeat(8)}{i+1}.md</p>)}
    {nested&&<EGModal open title={zh?'说明':'Details'} onClose={()=>setNested(false)}>
      <p>{zh?'请核对文件列表。':'Review the file list.'}</p>
    </EGModal>}
  </EGModal>
}
function Fixture({mode,theme,density,language,long,staticOverlay,emptyList,special}) {
  const zh=language==='zh'
  const [open,setOpen]=useState(false)
  const close=()=>setOpen(false)
  const show=()=>{
    const count=long?24:3
    const title=zh?'整理每周进展':'Prepare weekly notes'
    const sessions=Object.fromEntries(['A','B','C'].map((id,i)=>[id,{meta:{id,title:i<2?'GROUP '+title+' '+id:title,cwd:'demo/workspace',workItemId:i<2?'g':'c',status:'idle'},pendingPermissions:special&&i===0?[{requestId:'offline'}]:[]}]))
    const items=emptyList?[]:Array.from({length:count},(_,i)=>({id:'task-'+i,projectId:'demo',title:zh?['检查改动范围','整理版本记录','核对交付要求'][i%3]:'Check deliverables',description:'docs/review/'+String(i+1).padStart(2,'0')+'.md',status:i%2?'verifying':'queued'}))
    useStore.setState(s=>({
      ready:true,order:Object.keys(sessions),sessions,activeId:'A',history:[],providers:[],
      settings:{...s.settings,language,theme,layout:{...s.settings.layout,chatDensity:density}},
      workbench:{...s.workbench,pluginRegistry:{items:[]},pluginRegistryLoading:false},
      workflowAttentionWorkItems:items,workflowAttentionSupervisorRuns:special?['running','paused','failed'].map((status,i)=>({id:'run-'+i,workItemId:'draft-'+i,projectId:'demo',status,retryCount:i,maxRetries:3})):[],workflowAttentionLoading:false,
      workflowAttentionError:null,workflowAttentionActionError:null,refreshWorkflowAttention:empty,
      taskSnapshots:[],modelAttemptReconciliations:[],taskSnapshotsLoading:false,
      taskSnapshotsError:null,showTaskRecovery:true,setShowTaskRecovery:close,
      refreshProjectWorkspaces:empty,projectWorkspaces:[],preferredProjectWorkspaceId:'',
      rewindPanel:{open:true,messageId:emptyList?undefined:'message',sourceText:''},closeRewindPanel:close,
      restoreCheckpoint:async(id,m,preview)=>{
        if(!preview)stop()
        window.actions.push(['preview',m])
        return {mode:m,canRewind:true,filesChanged:Array.from({length:count},(_,i)=>'src/components/'+['Message.tsx','Search.tsx','Entry.tsx'][i%3]+'-'+i),insertions:8,deletions:2,chatRemovedEntries:3}
      },
      setShowCommandPalette:close,setShowNewSession:stop,setShowSettings:flag=>{window.actions.push(['settings',flag])},
      selectSession:stop,resumeFromHistory:stop,openProjectWorkspace:stop,controlWorkflowSupervisorRun:stop,
      recoverTaskSnapshot:stop,deleteTaskSnapshot:stop,resolveTaskEffect:stop,resolveTaskDagFinalization:stop,
      openLatestRewindPanel:stop,openDiffPanel:stop,openBrowserPanel:stop,openFilesPanel:stop,
      openWorktreePanel:stop,openTerminalPanel:stop,openPluginRegistryPanel:stop,openSubagentPanel:stop,
      openRoutinePanel:stop,openMemoryPanel:stop,updateSettings:stop,setModel:stop,loadPluginRegistryForSlash:stop
    }))
    setOpen(true)
  }
  return <main style={{height:'100vh',padding:'16px',background:'var(--eg-bg-app)'}} data-view={mode}>
    <button type="button" id="launch" onClick={show}>{zh?'打开':'Open'}</button>
    {open&&(mode==='palette'?<CommandPalette/>:mode==='routine'?<RoutineEditor onClose={close}/>:mode==='rewind'?<RewindPanel/>:mode==='drawer'?<TaskRecoveryModal/>:<Modal {...{close,zh,long,staticOverlay}}/>)}
    <button type="button" id="workspace">{zh?'工作区':'Workspace'}</button>
  </main>
}
let sequence=0
window.render=(params)=>{
  Object.assign(document.documentElement.dataset,{theme:params.theme,density:params.density})
  document.documentElement.lang=params.language
  root.render(<Fixture key={++sequence} {...params}/>)
}
