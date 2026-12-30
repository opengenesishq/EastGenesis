const state={sessions:{},order:[],history:[],settings:{language:'zh'},workbench:{pluginRegistry:{items:[]}},taskSnapshots:[],modelAttemptReconciliations:[],workflowAttentionWorkItems:[{id:'1',title:'本地演示',status:'queued'}],workflowAttentionSupervisorRuns:[],ready:true,showTaskRecovery:true,setShowTaskRecovery(){window.layer('')},setShowCommandPalette(){window.layer('')}}
export function useStore(f){return f(state)}
export function useT(){return k=>({composerSaveAddition:'保存补充要求',commandPalettePlaceholder:'搜索命令或会话…',commandSectionCommand:'命令'}[k]||k)}
export function modelOptionsForProvider(){return []}
export function desktopShortcutPlatform(){return 'other'}
export function buildPaletteCommands(){return ['新任务','设置','打开文件'].map((title,i)=>({title,id:String(i),hint:'提示'}))}
export function buildPluginCommands(){return []}
export function taskPaletteItems(){return []}
export function filterCommandItems(q,list){return list.filter(x=>x.title.includes(q))}
export function projectedPaletteItems(p,items){return items}
export function runPaletteItem(item,close){window.chosen=item.id;close()}
export function useExperienceProjection(){return 'studio'}
export function requestProjectWorkspaceNavigation(){}
export function modelAttemptMatchesSnapshot(){return false}
export function isTaskSnapshotRecoverable(){return false}
export function TaskRecoveryItem(){return null}
export function ModelAttemptRecoveryPanel(){return null}
