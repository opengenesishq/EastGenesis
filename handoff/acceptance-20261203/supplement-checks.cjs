const fs=require('node:fs'),path=require('node:path');
module.exports=async({page,artifact,base})=>{
 const ws=path.dirname(artifact),results={};
 const save=()=>fs.writeFileSync(path.join(base,'supplement-results.json'),JSON.stringify(results,null,2));
 const attempt=async(k,fn)=>{try{results[k]=await fn()}catch(e){results[k]={error:e.message}}save()};
 fs.writeFileSync(path.join(ws,'package.json'),JSON.stringify({name:'acceptance-fixture',private:true,scripts:{test:'node --test calculate.test.cjs'}}));
 fs.writeFileSync(path.join(ws,'calculate.js'),'exports.addAcceptanceNumbers = (a, b) => a + b');
 fs.writeFileSync(path.join(ws,'calculate.test.cjs'),"const assert=require('node:assert/strict'); const {test}=require('node:test');const {addAcceptanceNumbers}=require('./calculate');test('acceptance-addition',()=>assert.equal(addAcceptanceNumbers(2,3),5))");
 fs.writeFileSync(path.join(ws,'math-input.ts'),'export function acceptanceSum(x: number, y: number) { return x + y }');
 fs.writeFileSync(path.join(ws,'math-caller.ts'),"import { acceptanceSum } from './math-input'; export const sample = acceptanceSum(4, 6);");
 const skillDir=path.join(ws,'.caogen','skills','acceptance-hello');fs.mkdirSync(skillDir,{recursive:true});fs.writeFileSync(path.join(skillDir,'SKILL.md'),'---\nname: acceptance-hello\ndescription: An isolated acceptance fixture for listing a project skill.\n---\nReturn the words hello acceptance.');
 const click=async sel=>{await page.waitForSelector(sel,{visible:true,timeout:4500});await page.click(sel);await new Promise(resolve=>setTimeout(resolve,120))};
 await attempt('project-tests',async()=>{await click('#workbench-tab-files');await click('[data-developer-view="tests"]');await click('[data-project-test-command] button');await page.waitForFunction(()=>document.querySelector('.test-output')?.innerText?.includes('acceptance-addition'),{timeout:10000});await page.screenshot({path:path.join(base,'project-tests.png')});return page.$eval('[data-project-test-panel]',e=>e.innerText.slice(-1350))});
 await attempt('symbols',()=>page.evaluate(async()=>{const a=window.agentDesk,id=(await a.listSessions())[0].id,r=await a.searchProjectSymbols(id,'acceptanceSum',20);return JSON.parse(JSON.stringify(r).slice(0,6500))}));
 await attempt('project-skill',()=>page.evaluate(async()=>{const a=window.agentDesk,id=(await a.listSessions())[0].id,r=await a.scanPluginRegistry(id);return {sample:(r.items||[]).filter(x=>JSON.stringify(x).includes('acceptance-hello')).map(x=>({name:x.name,title:x.title,kind:x.kind,status:x.status,source:x.source})),itemCount:r.items?.length,diagnostics:r.diagnostics?.length}}));
 await attempt('webpage',async()=>{await click('#workbench-tab-browser');const id=await page.evaluate(async()=>(await window.agentDesk.listSessions())[0].id);const opened=await page.evaluate(id=>window.agentDesk.openBrowser(id,'https://example.org/'),id);
 await new Promise(resolve=>setTimeout(resolve,3000));const tabs=await page.evaluate(id=>window.agentDesk.listBrowserTabs(id),id);
 return {opened:opened?.ok,error:opened?.error,targets:tabs.tabs.map(x=>({title:x.title,url:x.url,loading:x.loading}))}});
};
