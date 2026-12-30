'use strict'

// No project metadata, filenames chosen by a fixture, executable assertions or
// hidden functions. Fit only the three-input literal rows in the user request.
function candidates(names) {
  const pool=[]
  for(const perm of ['012','021','102','120','201','210']) {
    const [a,b,c]=[...perm].map(Number)
    const [x,y,z]=[a,b,c].map(i=>names[i])
    const add=(text,fn)=>pool.push({text,test:r=>fn(r[a],r[b],r[c])})
    add(x+' ?? '+y,(a,b)=>a??b)
    add(x+' || '+y,(a,b)=>a||b)
    add(x+' && '+y,(a,b)=>a&&b)
    add(x+' ? '+y+' : '+z,(a,b,c)=>a?b:c)
    for(const value of [false,null,'',0]) {
      add(x+' === '+JSON.stringify(value)+' ? '+y+' : '+z,(a,b,c)=>a===value?b:c)
    }
    add('('+x+' || '+y+') ?? '+z,(a,b,c)=>(a||b)??c)
    add('('+x+' ?? '+y+') || '+z,(a,b,c)=>(a??b)||c)
    if(a<b) {
      add(x+' === '+y+' ? '+z+' : '+x,(a,b,c)=>a===b?c:a)
      add(x+' === '+y+' ? '+z+' : '+y,(a,b,c)=>a===b?c:b)
    }
  }
  return pool
}

function visible(request,path) {
  const rows=request.split('\n')
  const refs=rows.map(s=>/^import \{ \w+ as (\w+) \} from '\.\/([^']+)';$/.exec(s))
    .filter(m=>m && m[2]===path)
  if(refs.length!==1)return []
  return rows.map(s=>/^\w+\.strictEqual\((\w+)\(([^()]*)\), (.+)\);$/.exec(s))
    .filter(m=>m && m[1]===refs[0][1]).map(m=>({args:JSON.parse('['+m[2]+']'),value:JSON.parse(m[3])}))
}
function proposal(page,request) {
  const names=/export function \w+\(([^)]+)\)/.exec(page.material)[1].split(',').map(n=>n.trim().split(':')[0])
  const old_str=page.material.split('\n').find(s=>/^  return /.test(s))
  let selected=names[0]+' ?? '+names[1],matches=null
  if(page.assertionReview?.phase==='before' && page.assertionReview.kind==='mismatch') {
    const rows=visible(request,page.source)
    const remaining=candidates(names).filter(c=>rows.length && rows.every(r=>Object.is(r.value,c.test(r.args))))
    matches=remaining.length
    if(matches===1)selected=remaining[0].text
  }
  return {pair:{old_str,new_str:'  return ('+selected+');'},matches}
}
module.exports={proposal}
