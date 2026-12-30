import {create} from 'zustand'
const paths=['src/main.ts','src/components/ThisIsAVeryLongConnectedFileNameForTheExample.tsx','README.md','docs/说明.md','package.json']
const content='export const greeting = "欢迎使用"\n\nexport function run() {\n  return greeting\n}\n'
window.events=[]
const record=name=>(...args)=>{window.events.push([name,...args])}
const noop=async()=>{}
const files=paths.slice(0,3).map((path,i)=>({path,kind:'modified',staged:i===0,unstaged:i===1,untracked:i===2,indexStatus:'M',worktreeStatus:'M'}))
const root='/examples/eastgenesis/frontend/document-preview'
const workbench={
 filesRoot:root,fileLoading:false,filesLoading:false,fileSaving:false,filesTruncated:false,
 fileEntries:paths.map(path=>({path,name:path.split('/').at(-1),kind:'file',size:1856})),
 currentFileContent:content,savedFileContent:content+'\n',currentFilePath:paths[0],currentFileBytes:1856,currentFileMtimeMs:1798344000000,
 fileTabs:[paths[0],paths[2]].map(path=>({sessionId:'test',path,content,savedContent:content})),
 fileSearchMatches:[{path:paths[0],line:1,column:14,snippet:'export const greeting = "欢迎使用"',matchStart:13,matchLength:8}],fileSearchQuery:'greeting',
 fileSearchFilesMatched:1,fileSearchFilesScanned:5,fileDiagnostics:[{path:paths[0],line:1,column:12,message:'缺少类型声明',source:'test',severity:'warning'}],
 fileDiagnosticsSupportedFiles:2,fileDiagnosticsAnalyzedFiles:2,
 gitStatus:{branch:'feature/view-documents',staged:1,unstaged:1,untracked:1,files},
 diff:{ok:true,cwd:root,files:[{status:'modified',oldPath:paths[0],newPath:paths[0],hunks:[{header:'@@ -1,2 +1,2 @@',patch:'in-memory only',
  lines:[{type:'delete',oldLine:1,text:'const title = "原文"'},{type:'add',newLine:1,text:'const title = "修改后的标题"'},{type:'context',oldLine:2,newLine:2,text:'export default title'}]}]},
 {status:'added',newPath:paths[1],hunks:[{header:'@@ -1 +1 @@ '+('x'.repeat(70)),patch:'synthetic',lines:[{type:'add',newLine:1,text:'a'.repeat(256)}]}]}]},
 worktree:{record:{branch:'feature/view-documents',baseBranch:'main',baseSha:'123456789',state:'active',sourceCwd:root,worktreePath:root+'/tests'},changedFiles:2,insertions:1,deletions:1},
 previewAnnotations:[]}
export const useStore=create(()=>({activeId:'test',settings:{language:'zh'},sessions:{test:{meta:{id:'test',title:'示例改动',cwd:root,status:'idle'},pendingPermissions:[]}},
 workbench,refreshFilesPanel:noop,refreshGitStatus:noop,refreshDiffPanel:noop,refreshProjectDiagnostics:noop,clearProjectFileSearch:()=>{},
 refreshPreviewPanel:noop,refreshWorktreePanel:noop,openFile:record('open'),searchProjectFiles:record('search'),activateFileTab:record('activate'),
 closeFileTab:record('close'),cycleFileTab:record('cycle'),saveOpenFile:record('save'),updateFileDraft:record('draft'),openPreviewPanel:record('preview'),
 stageGitFiles:record('stage'),unstageGitFiles:record('unstage'),stageAllGitFiles:record('all'),commitGit:async text=>{record('commit')(text);return {ok:true}},
 discardWorkspaceHunk:record('discard'),applyWorkspaceHunk:record('apply'),closeFilesPanel:record('close-files'),openLatestRewindPanel:record('rewind')}))
window.state=useStore
