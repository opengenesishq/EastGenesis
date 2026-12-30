'use strict'
// Source review helper only. Run in the production copy. Does not touch application entry points or out.
const p=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),esbuild=require('esbuild')
const dst=p.resolve(process.argv[2])
fs.mkdirSync(dst,{recursive:false})
const hash=s=>crypto.createHash('sha256').update(s).digest('hex')
const source=[
"import './src/renderer/src/design-system/design-tokens.css'",
"import './src/renderer/src/styles.css'",
"import {mountDesignSystem} from './src/renderer/src/design-system/showcase-mount'",
"mountDesignSystem()"
].join('\n')
const built=esbuild.buildSync({stdin:{contents:source,sourcefile:'qa-preview.tsx',loader:'tsx',resolveDir:process.cwd()},bundle:true,metafile:true,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','import.meta.hot':'undefined'},format:'iife',target:'chrome116',write:false,legalComments:'inline',minify:true,outfile:'qa-preview.js'})
const all=Object.keys(built.metafile.inputs).map(n=>n.replaceAll('\\','/'))
const files=all.filter(k=>k.startsWith('src/'))
if(!files.includes('src/renderer/src/design-system/ComponentShowcase.tsx')||files.some(k=>!/^src\/renderer\/src\/(design-system\/|styles\.css$|hooks\/use-focus-trap\.ts$)/.test(k)))throw Error('Unexpected dependency set')
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text
const css=built.outputFiles.find(f=>f.path.endsWith('.css')).text
if(/<\/style/i.test(css)||/<\/script/i.test(js)||/\b(?:fetch|WebSocket|XMLHttpRequest)\s*\(/.test(js))throw Error('Unexpected code in offline preview')
const html='<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'"><title>EastGenesis · 本地样板复现 · 仅供复验</title><style>'+css+'</style></head><body><div id="root"></div><script>'+js+'</script></body></html>'
const meta={purpose:'Temporary QA build of existing showcase. No Electron preload, onboarding, menu, account, network, IPC, files or execution. This preview did not ship in the submitted candidate.',entry:source,esbuild:esbuild.version,sourceHashes:Object.fromEntries(files.map(f=>[f,hash(fs.readFileSync(f))])),sha256:hash(html),bytes:Buffer.byteLength(html)}
fs.writeFileSync(p.join(dst,'preview.html'),html,{flag:'wx'})
fs.writeFileSync(p.join(dst,'preview-build.json'),JSON.stringify(meta,null,2)+'\n',{flag:'wx'})
console.log(meta.sha256,meta.bytes,files)
