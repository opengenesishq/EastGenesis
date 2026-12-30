import { createRoot } from 'react-dom/client'
import { useStore } from 'fixtureState'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import FilePanel from './src/renderer/src/components/workbench/FilePanel'
import DiffPanel from './src/renderer/src/components/workbench/DiffPanel'
import PreviewPanel from './src/renderer/src/components/workbench/PreviewPanel'
import RefactorPanel from './src/renderer/src/components/workbench/RefactorPanel'
import WorktreePanel from './src/renderer/src/components/workbench/WorktreePanel'
import OfficeArtifactRevision from './src/renderer/src/components/workbench/office-revision/OfficeArtifactRevision'
const app=createRoot(document.getElementById('mount'))
const doc={id:'d1',digest:'local-synthetic',title:'版本说明示例',version:1,kind:'document',latest:true,deliveryScope:'current'}
const slide={...doc,id:'s1',title:'演示页示例',kind:'presentation'}
const sheet={...doc,id:'x1',title:'工作表示例',kind:'spreadsheet'}
const sample={scope:{sessionId:'test',workItemId:'test'},artifacts:[doc,slide,sheet]}
window.agentDesk={
  discoverProjectTests:async()=>({ok:true,commands:window.testCommands||[]}),
  getProjectRefactorRecovery:async()=>({status:'none'}),
  getTypeScriptDiagnostics:async()=>({ok:true,diagnostics:[]}),
  getTypeScriptHover:async()=>({ok:true,markdown:'export const greeting: string'}),
  prepareWorktreePullRequestDraft:async()=>({defaults:{title:'示例改动',body:'本地模拟草稿。'},capability:{available:false,message:'离线模拟'},snapshot:{
    binding:{repoRoot:'/sample/demo',branch:'feature/documentation'},branches:[{name:'main'},{name:'stable'}],digest:'example',baseBranch:'main',headSha:'1234567890123',commits:[],commitCount:0,files:[],dirty:{staged:1,unstaged:0,untracked:0,conflicted:0}}}),
  inspectPullRequestWorkspace:async()=>({available:false,message:'仅演示界面，未连接远端仓库。'}),
  inspectOfficeArtifact:async({artifactId})=>({artifact:sample.artifacts.find(a=>a.id===artifactId),scope:sample.scope,
    checks:[],coverage:{complete:true,paragraphCount:2,cellCount:1,slideCount:2},editability:{editable:true,reasons:[]},
    paragraphs:[{id:'p1',index:0,text:'可编辑的示例段落',editable:true},{id:'p2',index:1,text:'只读段落',editable:false}],
    slides:[{id:'s1',index:0,name:'演示第一页'},{id:'s2',index:1,name:'演示第二页'}],
    slideSequence:{editable:true,nodeDigest:'sample'},slideTexts:[{slideId:'s1',shapeId:'t1',name:'标题',text:'演示标题',editable:true}],
    sheets:[{id:'t',name:'月报'}],cells:[{sheetId:'t',address:'A1',type:'number',value:3,editable:true}]})
}
window.confirm=(message)=>{window.events.push(['cancel-confirm',message]);return false}
const initial=useStore.getState().workbench
window.show=(view,lang='zh',theme='light',width=0)=>{
 document.documentElement.dataset.theme=theme
 document.getElementById('mount').style.width=width?width+'px':'100%'
 const html=view==='html', inFile=view==='files'||html||view==='empty'
 const path=html?'src/intro.html':view==='empty'?undefined:'src/main.ts'
 const content=html?'<main>离线预览 · 当前草稿</main>':initial.currentFileContent
 const saved=html?'<main>已保存版本</main>':initial.savedFileContent
 const previewType=view==='office'?'office':view==='csv'?'csv':'text'
 const preview={ok:true,path:'report.'+previewType,type:previewType,content:previewType==='office'?'# Word · 示例\n## 第一页\n第一段说明\n## 第二页\n第二段说明':previewType==='csv'?'User,Group\nAnna,Engineering\nSam,QA':'Preview of a local note.\nThis is the second line.\nPreview complete.'}
 useStore.setState({settings:{language:lang},workbench:{...initial,preview,previewPath:preview.path,currentFileContent:content,savedFileContent:saved,currentFilePath:path,
  fileTabs:!path?[]:[{sessionId:'test',path,content,savedContent:saved},initial.fileTabs[1]],activePanelId:inFile?'files':view}})
 window.epoch=(window.epoch||0)+1
 app.render(<div key={window.epoch} id="panel" style={{height:'100%',overflow:'auto'}}>
 {inFile?<FilePanel/>:view==='diff'?<DiffPanel/>:view==='worktree'?<WorktreePanel/>:view==='refactor'?<RefactorPanel/>:view==='revision'?<OfficeArtifactRevision snapshot={sample}/>:<PreviewPanel/>}
 </div>)
}
window.show('files')
