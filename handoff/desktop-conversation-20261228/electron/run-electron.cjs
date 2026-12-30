'use strict'
// node run-electron.cjs <isolated source tree with built out/> <empty output folder> baseline|candidate [matrix row]
const fs = require('node:fs'), p = require('node:path'), os = require('node:os')
const {spawnSync} = require('node:child_process')
const {createRequire} = require('node:module')
const build = p.resolve(process.argv[2])
const dir = p.resolve(process.argv[3])
const role = process.argv[4]
if (!['baseline','candidate'].includes(role)) throw new Error('Expected baseline or candidate')
const req = createRequire(p.join(build,'package.json'))
const ts = req('typescript')
const text = fs.readFileSync(p.join(build,'src/renderer/src/store.ts'),'utf8')
const source = ts.createSourceFile('store.ts',text,ts.ScriptTarget.ESNext,true)
function decode(node) {
  if(ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map(a=>[a.name.text,decode(a.initializer)]))
  if(ts.isArrayLiteralExpression(node)) return node.elements.map(decode)
  if(ts.isNumericLiteral(node)) return Number(node.text)
  if(ts.isStringLiteral(node)) return node.text
  if(node.kind===ts.SyntaxKind.TrueKeyword) return true
  if(node.kind===ts.SyntaxKind.FalseKeyword) return false
  if(node.kind===ts.SyntaxKind.NullKeyword) return null
  throw new Error('Expected literal in renderer defaults')
}
let defaults
function visit(node) {
  if(ts.isPropertyAssignment(node)&&node.name.text==='settings'&&ts.isObjectLiteralExpression(node.initializer)
    &&node.initializer.properties.some(n=>n.name?.text==='driveMode')&&node.initializer.properties.some(n=>n.name?.text==='layout')) defaults=decode(node.initializer)
  ts.forEachChild(node,visit)
}
visit(source)
if(!defaults?.layout) throw new Error('Renderer defaults unavailable')
for(const item of ['out/renderer/index.html','out/preload/index.js']) if(!fs.existsSync(p.join(build,item))) throw Error('Missing built asset '+item)
const rows = [
  [1320,860,'zh','light','comfortable'],
  [1024,768,'en','dark','compact'],
  [780,620,'en','light','comfortable'],
  [360,540,'zh','dark','compact'],
  [360,540,'en','light','comfortable'],
  [900,650,'zh','light','compact'],
  [899,650,'zh','light','compact']
].map(([width,height,lang,theme,density])=>({width,height,lang,theme,density,id:[width,lang,theme,density].join('-')}))
const matrix = process.argv[5] ? rows.filter((_,i)=>String(i)===process.argv[5]) : rows
if(!matrix.length) throw Error('Unknown matrix index')
fs.mkdirSync(dir,{recursive:false})
const profile=fs.mkdtempSync(p.join(os.tmpdir(),'eg-home-electron-'))
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|homedrive|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
for(const key of ['TEMP','TMP','LOCALAPPDATA','APPDATA','USERPROFILE','HOME','CAOGEN_USER_DATA_DIR','CAOGEN_MEMORY_DIR']){
  env[key]=p.join(profile,key==='HOME'?'USERPROFILE':key)
  fs.mkdirSync(env[key],{recursive:true})
}
for(const name of ['Documents','Desktop','Downloads','Pictures','Videos','Music','AppData/Local','AppData/Roaming']) fs.mkdirSync(p.join(env.USERPROFILE,name),{recursive:true})
Object.assign(env,{CAOGEN_RUN_REAL_PROVIDER:'',CAOGEN_DISABLE_GPU:'1',ELECTRON_NO_ATTACH_CONSOLE:'1'})
const config = p.join(profile,'input.json')
fs.writeFileSync(config, JSON.stringify({build,dir,role,matrix,defaults,profile}))
const child = spawnSync(req('electron'),[
  '--disable-background-networking','--disable-component-update','--disable-sync','--disable-gpu',
  '--user-data-dir='+env.CAOGEN_USER_DATA_DIR,'--force-device-scale-factor=1',p.join(__dirname,'electron-flow.cjs'),config
], {env,windowsHide:true,cwd:profile,encoding:'utf8',timeout:180000})
if (child.error) throw child.error
if(child.stderr) process.stderr.write(child.stderr.slice(0,1600))
if(child.stdout) process.stdout.write(child.stdout.slice(0,1600))
const report = p.join(dir,'electron-flow.json')
if(fs.existsSync(report)){
  const data = JSON.parse(fs.readFileSync(report,'utf8'))
  for(const a of data.rows) console.log(a.id, a.checks.length, a.checks.filter(z=>!z.pass).map(o=>o.id), a.error||'', a.warnings||[])
  console.log('Outcome',data.outcome,'Exit',child.status,'Exceptions',data.errors,'Blocked',data.violations,'Network',data.network)
}
process.exitCode=child.status ?? 2
