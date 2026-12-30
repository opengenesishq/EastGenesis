// Runs only in an explicitly enabled practice. No output channels, no
// external imports and no capture API. Keep a short pre-roll for command
// onsets. Emit only bounded, voiced PCM snippets, never a continuous feed.
class PracticeCommandFrames extends AudioWorkletProcessor {
  constructor() {
    super()
    this.live=sampleRate===16000
    this.port.postMessage(this.live?'ready':'unsupported')
    this.prefix=new Int16Array(2400)
    this.index=0
    this.speech=new Int16Array(75200)
    this.used=0
    this.tail=0
    this.voiced=0
    this.hot=0
    this.ignore=false
    this.port.onmessage=e=>{
      if(e.data==='close'){
        this.live=false
        this.prefix.fill(0)
        this.speech.fill(0)
      }
    }
  }
  process(inputs) {
    if(!this.live)return false
    const block=inputs[0]?.[0]
    if(!block?.length)return true
    let power=0
    for(const value of block){
      if(!Number.isFinite(value)){
        this.live=false
        this.prefix.fill(0)
        this.speech.fill(0)
        this.port.postMessage('unsupported')
        return false
      }
      power+=value*value
    }
    const loud=power>block.length*0.0002
    this.hot=loud?this.hot+block.length:Math.max(0,this.hot-block.length)
    this.tail=loud?0:this.tail+block.length
    if(this.ignore){
      if(this.tail>5500){this.ignore=false;this.hot=0}
      return true
    }
    if(!this.used&&this.hot>=480){
      this.speech.set(this.prefix.subarray(this.index))
      this.speech.set(this.prefix.subarray(0,this.index),this.prefix.length-this.index)
      this.used=this.prefix.length
      this.voiced=this.hot-block.length
      this.port.postMessage('activity')
    }
    if(this.used&&loud)this.voiced+=block.length
    for(const value of block) {
      const v=Math.round(Math.max(-1,Math.min(1,value))*32767)
      this.prefix[this.index]=v
      this.index=(this.index+1)%this.prefix.length
      if(this.used&&this.used<this.speech.length)this.speech[this.used++]=v
    }
    if(this.used&&(this.tail>=5500||this.used>=this.speech.length)){
      const tooLong=this.used>=this.speech.length
      if(!tooLong&&this.voiced>=1640){
        const clip=this.speech.slice(0,this.used).buffer
        this.port.postMessage(clip,[clip])
      } else this.port.postMessage('discarded')
      this.speech.fill(0)
      this.prefix.fill(0)
      this.used=this.voiced=this.index=this.hot=0
      this.ignore=tooLong
    }
    return true
  }
}
registerProcessor('practice-command-frames',PracticeCommandFrames)
