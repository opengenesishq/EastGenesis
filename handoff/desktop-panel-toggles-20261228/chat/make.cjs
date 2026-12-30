'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const stage=process.argv[2]
if(!['before','after'].includes(stage))throw Error('bad output stage')
const out=path.join(__dirname,stage)
fs.mkdirSync(out,{recursive:true})
for(const name of ['build-chat.cjs','fake-state.tsx'])fs.copyFileSync(path.join(__dirname,name),path.join(out,name))
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const result=require('node:child_process').spawnSync(process.execPath,[path.join(out,'build-chat.cjs')],{cwd:process.cwd(),stdio:'inherit'})
if(result.status!==0)throw Error('build failed')
const modules=JSON.parse(fs.readFileSync(path.join(out,'inputs.json'),'utf8')).filter(f=>!f.endsWith('fake-root.tsx'))
const meta={stage,source:process.cwd(),node:process.version,created:new Date().toISOString(),inputs:Object.fromEntries(modules.map(f=>[f,sha(f)])),fixtures:Object.fromEntries(['fake-state.tsx','build-chat.cjs'].map(f=>[f,sha(path.join(out,f))]))}
fs.writeFileSync(path.join(out,'source.json'),JSON.stringify(meta,null,2))

