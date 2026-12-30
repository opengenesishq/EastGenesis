module.exports=async function({page,child,browser,userData,executable,launchArgs,waitForDebugPort,waitForPage,port,base}){
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),pp=require('puppeteer-core');let results={},b2,c2
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const ck=async(k,f)=>{try{results[k]=await f()}catch(e){results[k]={testError:e.message}}fs.writeFileSync(path.join(base,'relaunch.json'),JSON.stringify(results,null,2))}
const click=async(s)=>{await page.waitForSelector(s,{visible:true,timeout:5000});await page.click(s);await wait(130)}
await ck('plugins',async()=>{await click('[data-sidebar-action="personal-menu"]');await click('[data-sidebar-action="settings"]');const list=await page.$$('button');for(const el of list){if((await el.evaluate(e=>e.innerText.trim()))==='插件 / 技能'){await el.click();break}}await wait(400);const t=await page.$eval('.settings-page',e=>e.innerText.slice(-1400));await page.screenshot({path:path.join(base,'plugins.png')});await click('.settings-page-back');return t})
await ck('startSlow',async()=>{const el=await page.waitForSelector('.composer textarea',{visible:true,timeout:5000});await el.click();await el.type('QA_SLOW_TURN');await page.keyboard.press('Enter');await page.waitForSelector('.chat-controls .btn-danger',{visible:true,timeout:5000});await wait(500);return true})
if(results.startSlow===true){try{
browser.disconnect();const ended=new Promise(r=>child.once('exit',r));child.kill();await Promise.race([ended,wait(3000)]);await wait(500)
c2=spawn(executable,launchArgs,{stdio:'ignore',env:{...process.env,CAOGEN_USER_DATA_DIR:userData,CAOGEN_MEMORY_DIR:path.join(userData,'memory'),OPENAI_API_KEY:'',ANTHROPIC_API_KEY:''}})
await waitForDebugPort(port);b2=await pp.connect({browserURL:'http://127.0.0.1:'+port,defaultViewport:null});page=await waitForPage(b2);await page.waitForSelector('.sidebar',{visible:true,timeout:15000});await wait(2200)
await ck('historyRecovery',async()=>{const former=await page.$$eval('[data-sidebar-task]',a=>a.map(x=>x.innerText));let e=await page.$('[data-sidebar-action="recovery-center"]'),label=e?await e.evaluate(x=>x.innerText):null;if(e){await e.click();await wait(300)}await page.screenshot({path:path.join(base,'recovery.png')});return {former,label,text:await page.$eval('.app',e=>e.innerText.slice(-1200)),snapshots:await page.evaluate(async()=>{let s=await window.agentDesk.listTaskSnapshots();return Array.isArray(s)?s.map(x=>({status:x.status,run:x.run?.status})):Object.keys(s)})}})
}finally{try{await b2?.close()}catch{}c2?.kill()}}
}
