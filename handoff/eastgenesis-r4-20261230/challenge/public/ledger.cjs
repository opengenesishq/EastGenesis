'use strict'
// The adapters are passed explicitly so the verifier can interpret the three expressions safely.
module.exports=function summarize(events,normalize,movement,balance){
  const bySku=new Map()
  for(const {raw,kind,qty} of events){
    const key=normalize(raw)
    const delta=movement(kind,qty)
    bySku.set(key,balance(bySku.get(key)??0,delta))
  }
  return [...bySku]
}
