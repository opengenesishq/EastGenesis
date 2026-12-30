'use strict'
// Keep the original symlink assertion and exit code. On a host without symlink
// privileges a second, explicitly narrower run still exercises real Git and recovery.
const {spawnSync}=require('child_process'), fs=require('fs'), path=require('path'), assert=require('assert/strict')
const root=process.cwd()
assert(fs.existsSync('inputs.json') && fs.existsSync('manifest.json')===false && fs.existsSync('tmp') && !fs.existsSync('.git'))
const source='scripts/workspace-handoff-required.mjs'
const opts={env:{...process.env,HOME:path.join(root,'home'),USERPROFILE:path.join(root,'home'),TEMP:path.join(root,'tmp'),TMP:path.join(root,'tmp'),GIT_CONFIG_GLOBAL:'NUL',GIT_CONFIG_NOSYSTEM:'1',GIT_TERMINAL_PROMPT:'0'},windowsHide:true,encoding:'utf8',timeout:130000}
for(const key of Object.keys(opts.env)) if(/^(OPENAI|ANTHROPIC|CAOGEN|ELECTRON|AWS|GEMINI)_|_API_KEY$/i.test(key))delete opts.env[key]
const run=(name,file)=>{
  const result=spawnSync(process.execPath,[file],opts)
  const log=[result.stdout,result.stderr,result.error?.message].filter(Boolean).join('\n')
  fs.writeFileSync('logs/'+name+'.txt',log,{flag:'wx'})
  console.log(name,result.status,log.slice(-500))
  return {status:result.status,log}
}
const full=run('worktree-original',source)
const status={full:full.status}
if (full.status!==0 && /EPERM: operation not permitted, symlink/.test(full.log)) {
  const script=fs.readFileSync(source,'utf8')
  const line="symlinkSync('a.txt', join(repo, 'link'))"
  assert.equal(script.split(line).length,2)
  const subset='regular-files-only.mjs'
  fs.writeFileSync(subset,script.replace(line,"console.log('LIMITATION Windows denied symlink, regular files only')").replace('binary, symlink and untracked','binary and untracked'),{flag:'wx'})
  status.regularFilesOnly=run('worktree-regular',subset).status
}
fs.writeFileSync('worktree-status.json',JSON.stringify(status,null,2),{flag:'wx'})
if(full.status!==0)process.exitCode=1
