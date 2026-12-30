'use strict'
// Create an adapted copy only. The original acceptance script stays intact.
const fs=require('node:fs'),p=require('node:path')
const input=process.argv[2]||p.resolve('test-results/phase3-independent-20261224/repro/project/store-races.cjs')
const text=fs.readFileSync(input,'utf8')
const begin=text.indexOf('async function sidebar() {')
const end=text.indexOf('async function main(){',begin)
if(begin<0||end<0)throw Error('Expected original sidebar() function was not found')
const next=(text.slice(0,begin)+"async function sidebar() { await require('./sidebar-races.cjs').runSidebar(record) }\n"+text.slice(end)).replace("scope:'Store + Sidebar function with simulated IPC, no execution'","scope:'Store with mocked IPC + mounted React Sidebar in headless Chrome with simulated store and IPC'")
fs.writeFileSync(p.join(__dirname,'store-races-adapted.cjs'),next,{flag:'wx'})
