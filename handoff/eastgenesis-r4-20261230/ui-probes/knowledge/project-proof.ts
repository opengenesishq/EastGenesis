import {openProjectWorkspaceStore} from './src/main/project-workspace/store'
import {searchProjectKnowledge} from './src/main/project-workspace/project-knowledge-search'
import {listWorkflowEvidence} from './src/main/task/workflow-ledger-api'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
async function main(){
 const phase = process.argv[2], base=join(process.cwd(),process.argv[3])
 mkdirSync(base,{recursive:true})
 const store=await openProjectWorkspaceStore(base)
 const records=[]
 for(const [id,marker,other] of [['alpha','ALPHA42','BETA57'],['beta','BETA57','ALPHA42']]){
   const path=join(base,id+'.md')
   if(phase==='seed'){
    writeFileSync(path,'# Orchid\n\nproject memo orchid priority '+marker+'\n',{flag:'wx'})
    await store.createWorkspace({id,name:id,kind:'office',resources:[{id:id+'-resource',kind:'knowledge_base',path}]})
   }
   const response=await searchProjectKnowledge(base,{projectId:id,query:'orchid priority'})
   const rows=response.results
   assert.equal(rows.length,1)
   const [row]=rows
   assert.equal(row.resourceId,id+'-resource')
   assert(row.snippet.includes(marker) && !row.snippet.includes(other))
   assert(!response.connectors.length && !response.connectorErrors.length)
   assert.equal(row.contentDigest,row.version)
   const evidence=await listWorkflowEvidence({projectId:id},base)
   assert(evidence.some(e=>e.evidenceId===row.evidenceId && 'sha256:'+e.contentDigest===row.contentDigest))
   assert(!JSON.stringify(evidence).includes(marker))
   const miss=await searchProjectKnowledge(base,{projectId:id,query:other})
   assert.equal(miss.results.length,0)
   records.push({id,marker,source:row.resourceId,evidenceId:row.evidenceId,version:row.version,otherHits:0})
 }
 console.log(JSON.stringify({phase,records}))
}
main().catch(error=>{console.error(error);process.exitCode=1})
