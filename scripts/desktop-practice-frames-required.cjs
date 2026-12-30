'use strict'
// Run the actual processor in a restricted VM with an in-memory MessagePort.
// No Electron, devices, WAV files or network.
const fs=require('node:fs')
const vm=require('node:vm')
const assert=require('node:assert/strict')
const script=new vm.Script(fs.readFileSync(require.resolve('../src/renderer/src/components/desktop-assist/practice-frames.js'),'utf8'))
const records=[]
function open(rate=16000) {
  let Processor
  const messages=[]
  class AudioWorkletProcessor {
    constructor(){this.port={postMessage:(v,transfer)=>{
      if(typeof v!=='string'){
        assert.equal(transfer.length,1)
        assert.equal(transfer[0],v)
        assert(v.byteLength>=6400&&v.byteLength<=160000&&v.byteLength%2===0)
      }
      messages.push(v)
    }}}
  }
  script.runInNewContext({sampleRate:rate,AudioWorkletProcessor,registerProcessor:(name,ctor)=>{
    assert.equal(name,'practice-command-frames')
    Processor=ctor
  }},{timeout:1000})
  const p=new Processor()
  assert.equal(messages.shift(),rate===16000?'ready':'unsupported')
  const block=(n=1,v=0,size=128)=>{
    const buffer=new Float32Array(size).fill(v)
    for(let i=0;i<n;i++)assert.equal(p.process([[buffer]]),true)
  }
  const close=()=>{
    p.port.onmessage({data:'close'})
    assert.equal(p.process([[new Float32Array(128).fill(1)]]),false)
    assert(p.prefix.every(v=>v===0)&&p.speech.every(v=>v===0))
  }
  return {p,messages,block,close}
}
function check(name,fn){
  const test=open()
  fn(test)
  test.close()
  records.push(name)
}
for(const rate of [0,44100,48000,96000]){
  const {p,messages,close}=open(rate)
  assert.equal(p.process([[new Float32Array(128).fill(1)]]),false)
  assert.deepEqual(messages,[])
  close()
  records.push('rate-'+rate)
}
check('silence-and-low-level',({block,p,messages})=>{
  block(1500)
  block(1000,0.005)
  for(const inputs of [[],[[]],[[new Float32Array(0)]]])assert.equal(p.process(inputs),true)
  assert.deepEqual(messages,[])
})
check('isolated-pulses',({block,messages})=>{
  for(let i=0;i<50;i++){block(3,0.25);block(6)}
  assert.deepEqual(messages,[])
})
check('short-activity-dropped',({block,messages})=>{
  block(12,0.5);block(44)
  assert.deepEqual(messages,['activity','discarded'])
})
check('interruption-and-single-segment',({block,messages})=>{
  block(25)
  block(3,0.3)
  assert.equal(messages.length,0)
  block(1,0.3)
  assert.deepEqual(messages,['activity'])
  block(40,0.25);block(42)
  assert.equal(messages.length,1)
  block(1)
  assert.equal(messages.length,2)
  const samples=new Int16Array(messages[1])
  assert.equal(samples.length,2400+128*(41+43))
  assert(samples.slice(0,2016).every(v=>v===0))
  assert(samples.slice(2016,2528).every(v=>v===Math.round(Math.fround(0.3)*32767)))
  assert(samples.slice(-5500).every(v=>v===0))
})
check('clipping-and-no-overlap',({block,messages})=>{
  for(const sign of [1,-1]){block(20,sign*2);block(60)}
  assert.equal(messages.length,4)
  assert.equal(messages[0],'activity')
  assert.equal(messages[2],'activity')
  assert(new Int16Array(messages[1]).every(v=>v===0||v===32767))
  assert(new Int16Array(messages[3]).every(v=>v===0||v===-32767))
})
check('continuous-noise-and-rearm',({block,messages})=>{
  block(2000,0.04);block(35);block(80,0.07)
  assert.deepEqual(messages,['activity','discarded'])
  block(46);block(18,0.1);block(46)
  assert.equal(messages[2],'activity')
  assert.equal(messages.length,4)
})
check('short-internal-pause',({block,messages})=>{
  block(18,0.05);block(25);block(18,0.05);block(60)
  assert.equal(messages.length,2)
})
check('variable-block-size',({block,messages})=>{
  for(const size of [64,128,256,512]){block(32,0.23,size);block(100,0,size)}
  assert.equal(messages.length,8)
})
check('close-during-speech',({block,messages})=>{
  block(40,0.11)
  assert.deepEqual(messages,['activity'])
})
for(const value of [NaN,Infinity,-Infinity])check('invalid-'+value,({p,messages,block})=>{
  block(20,0.3)
  assert.equal(p.process([[new Float32Array([value])]]),false)
  assert.deepEqual(messages,['activity','unsupported'])
  assert(p.prefix.every(v=>v===0)&&p.speech.every(v=>v===0))
})
console.log(JSON.stringify({passed:records.length,records}))
