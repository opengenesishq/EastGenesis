const fs=require('fs'),path=require('path'),req=require('module').createRequire(path.resolve('package.json'))
const puppeteer=req('puppeteer-core'),{build}=req('esbuild')
const output=__dirname, frontend='src/renderer/src'
const fixture = [
 "import React from 'react'","import {createRoot} from 'react-dom/client'","import DebugPanel from './src/renderer/src/components/workbench/DebugPanel'","import './src/renderer/src/styles.css'",
 "import {useStore} from './src/renderer/src/store'",
 "useStore.setState({activeId:null}); window.agentDesk={}; window.calls=[]",
 "const root=createRoot(document.getElementById('root')); root.render(<DebugPanel />)"
].join('\n')
async function probe(browser,label){
 const {outputFiles}=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:fixture},bundle:true,write:false,jsx:'automatic',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl'},define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},outfile:'debug-ab.js',plugins:[{name:'measure-callback',setup(b){b.onLoad({filter:/[\\/]workbench[\\/]DebugPanel\.tsx$/},args=>{
   const src = fs.readFileSync(label==='before'?path.join(__dirname,'../rc/baseline',frontend,'components/workbench/DebugPanel.tsx'):args.path,'utf8')
   return {contents:src.replace('debug.addBreakpoint(breakpointPath, line)','window.calls.push({path:breakpointPath,line});debug.addBreakpoint(breakpointPath, line)'),loader:'tsx'}
 })}}]})
 const page=await browser.newPage();await page.setOfflineMode(true);page.setDefaultTimeout(3000)
 const errors=[];page.on('pageerror',err=>errors.push(err.message));page.on('console',msg=>{if(['warn','warning','error'].includes(msg.type()))errors.push(msg.text())})
 await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>')
 await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text});await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text})
 const form='.debug-breakpoint-form'
 await page.waitForSelector(form+' input')
 await page.type(form+' input','src/example.ts')
 const read=()=>page.evaluate(()=>({calls:window.calls.slice(),row:[...document.querySelectorAll('.debug-breakpoint-row span')].map(node=>node.innerText),nextLine:document.querySelector('.debug-line-input').value}))
 await page.click(form+' [type="submit"]');const click=await read()
 await page.focus(form+' input');await page.keyboard.press('Enter');const enter=await read()
 await page.focus('.debug-line-input');await page.keyboard.down('Control');await page.keyboard.press('A');await page.keyboard.up('Control');await page.keyboard.type('0');await page.click(form+' [type="submit"]');const invalid=await read()
 await page.screenshot({path:path.join(output,'debug-'+label+'.png')});await page.close()
 return {label,click,enter,invalid,errors}
}
async function main(){
 const browser=await puppeteer.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']})
 try{
 const before=await probe(browser,'before'),after=await probe(browser,'after')
 const report={browser:await browser.version(),before,after};fs.writeFileSync(path.join(output,'debug-ab.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
