import {createRoot} from 'react-dom/client'
import './design-system/design-tokens.css'
import './styles.css'
import BrowserTabs from './components/workbench/BrowserTabStrip'
import HtmlFileWorkspace from './components/workbench/HtmlFileWorkspace'
import Activity from './components/studio/ActivityCenter'
const snap={contextId:'demo',contextEpoch:1,revision:1,selectionRevision:1,activeTabId:'A',tabs:['A','B','C'].map(tabId=>({tabId,title:'Page '+tabId,url:'about:blank',navigationRevision:1}))}
window.calls=[]
window.agentDesk={
 listBrowserTabs:async()=>snap,onBrowserTabsEvent:()=>()=>{},
 selectBrowserTab:async t=>{window.calls.push(t.tabId);return {...snap,activeTabId:t.tabId,revision:2}}
}
const zh=document.documentElement.lang==='zh'
window.activity={snapshot:{items:['running','waiting','idle'].map((status,i)=>({id:i,sessionId:'task'+i,archived:i===2,status,updatedAt:1798200000000,unread:!i,title:zh?['整理工作记录 · 核对本周待办事项','更新任务面板','归档记录'][i]:['Summarize this week and review pending actions','Update the task board','Archived task'][i]})),unreadCount:1}}
createRoot(document.querySelector('main')).render(<>
 <BrowserTabs contextId="demo" onSnapshot={()=>{}}/>
 <HtmlFileWorkspace sessionId="demo" path="sample.html" content="sample" savedContent="sample" saving={false}>sample.html</HtmlFileWorkspace>
 <Activity active />
</>)
