import workletUrl from './practice-frames.js?url&no-inline'
import type { PracticeAudioReply, PracticeAudioRequest } from '../../../../shared/desktop-assist-types'
import { practiceVoicePhrases } from '../../../../shared/desktop-practice-guide'

type State = 'starting'|'speaking'|'listening'|'recognizing'|'muted'|'unsupported'|'missed'
export type PracticeAudioStatus = {phase:State; mic:boolean; command?:string}
type Command = NonNullable<PracticeAudioReply['command']>

/** A single user-started exercise owns the stream, worklet, playback and
 * recognition channel. Closing revokes all four, including late permission
 * and recognizer results. The ordinary task microphone is never consulted. */
export class VoicePractice {
  private readonly api=window.agentDesk
  private readonly off:()=>void
  private readonly deadline:number
  private readonly timer:number
  private context?:AudioContext
  private stream?:MediaStream
  private worklet?:AudioWorkletNode
  private cancelStartup?:()=>void
  private source?:MediaStreamAudioSourceNode
  private player?:AudioBufferSourceNode
  private closed=false
  private ready=false
  private busy=false
  private talking=false
  private hint=''
  private pending?:'hint'|'progress'
  private buffer?:ArrayBuffer
  private echo=false
  private language:'zh'|'en'
  private command?:string

  constructor(readonly id:string, zh:boolean, private readonly listen:boolean, remainingMs:number,
    private readonly report:(status:PracticeAudioStatus)=>void,private readonly stop:()=>void) {
    this.language=zh?'zh':'en'
    this.deadline=performance.now()+remainingMs
    this.timer=window.setTimeout(()=>this.close(),remainingMs)
    this.off=this.api.onPracticeAudioEnd((id,reason)=>{
      if(id!==this.id)return
      if(reason==='voice-mute')this.command=practiceVoicePhrases[this.language][3]
      this.close(false,reason==='unavailable'?'unsupported':'muted')
    })
    this.status('starting')
    void this.open().catch(()=>this.unavailable())
  }

  private active():boolean {
    if(this.closed)return false
    if(document.hidden||performance.now()>=this.deadline){this.close();return false}
    return true
  }
  private status(phase:State):void {
    if(!this.closed)this.report({phase,mic:this.stream?.getAudioTracks().some(t=>t.readyState==='live')??false,command:this.command})
  }
  private async open():Promise<void>{
    const {capabilities:caps}=await this.call('ready')
    if(!this.active())return
    if(!caps?.speak||this.listen&&!caps.listen)throw new Error('speech package unavailable')
    const context=this.context=new AudioContext({sampleRate:16000})
    if(context.sampleRate!==16000)throw new Error('Unsupported sampling rate')
    await context.resume()
    if(!this.active())return
    if(this.listen) {
      // Refuse to activate the microphone until all prerequisites are present.
      await context.audioWorklet.addModule(workletUrl)
      if(!this.active())return
      const node=this.worklet=new AudioWorkletNode(context,'practice-command-frames',{numberOfInputs:1,numberOfOutputs:0,channelCount:1})
      // Confirm the processor's own rate and readiness before requesting access.
      await new Promise<void>((resolve,reject)=>{
        const finish=(ok:boolean):void=>{
          window.clearTimeout(timeout)
          this.cancelStartup=undefined
          node.port.onmessage=null
          if(ok)resolve()
          else reject(new Error('Audio processor unavailable'))
        }
        const timeout=window.setTimeout(()=>finish(false),3000)
        this.cancelStartup=()=>finish(false)
        node.onprocessorerror=this.cancelStartup
        node.port.onmessage=({data})=>finish(data==='ready')
      })
      if(!this.active())return
      node.onprocessorerror=this.unavailable
      if(!await this.api.requestVoiceMicrophonePermission())throw new Error('permission')
      if(!this.active())return
      await this.call('live')
      if(!this.active())return
      const stream=await navigator.mediaDevices.getUserMedia({
        audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false
      })
      if(!this.active()){stream.getTracks().forEach(t=>t.stop());return}
      this.stream=stream
      const tracks=stream.getAudioTracks()
      if(tracks.length!==1||tracks[0].readyState!=='live'||stream.getVideoTracks().length)throw new Error('input unavailable')
      tracks[0].addEventListener('ended',this.unavailable,{once:true})
      this.source=context.createMediaStreamSource(stream)
      node.port.onmessage=({data})=>{
        if(!this.active())return
        if(data==='unsupported'){this.unavailable();return}
        if(data==='activity'){
          this.talking=true
          this.interrupt()
          this.status('recognizing')
        }else if(data==='discarded'){
          this.talking=false
          this.status('missed')
          void this.pump()
        }else if(data instanceof ArrayBuffer){
          this.talking=false
          if(data.byteLength<6400||data.byteLength>160000||data.byteLength%2){this.status('missed');return}
          if(this.buffer)new Uint8Array(this.buffer).fill(0)
          this.buffer=data
          void this.pump()
        }
      }
      this.source.connect(node)
    }
    this.ready=true
    this.status(this.listen?'listening':'speaking')
    void this.pump()
  }

  private call(action:PracticeAudioRequest['action'],pcm?:ArrayBuffer):Promise<PracticeAudioReply>{
    return this.api.desktopPracticeAudio({id:this.id,action,...(pcm?{pcm}:{})})
  }

  update(key:string):void {
    if(!this.active()||key===this.hint)return
    this.interrupt()
    this.hint=key
    this.pending=key?'hint':undefined
    void this.pump()
  }
  repeat():void {
    if(!this.active()||!this.hint)return
    this.pending='hint'
    this.interrupt()
    void this.pump()
  }
  private interrupt():void {
    this.echo=false
    if(this.player){
      this.player.onended=null
      try {this.player.stop()}catch{/* already ended */}
      this.player.disconnect()
      this.player=undefined
    }
  }
  private async pump():Promise<void> {
    if(!this.active()||!this.ready||this.busy||this.talking)return
    this.busy=true
    try{
      while(this.active()&&!this.talking&&(this.pending||this.buffer)) {
        if(this.buffer){
          const pcm=this.buffer
          this.buffer=undefined
          this.status('recognizing')
          let response:PracticeAudioReply
          try {response=await this.call('command',pcm)}
          finally {new Uint8Array(pcm).fill(0)}
          if(!this.active())return
          if(!response.command){this.status('missed');continue}
          this.accept(response.command)
          continue
        }
        const kind=this.pending!
        this.pending=undefined
        const current=this.hint
        this.echo=true
        const {pcm}=await this.call(kind)
        if(!this.active()||!this.echo||this.buffer||this.talking||this.hint!==current||!pcm)continue
        if(!(pcm instanceof ArrayBuffer)||pcm.byteLength%2||!pcm.byteLength||pcm.byteLength>320000)throw new Error('audio')
        const ctx=this.context!
        const clip=ctx.createBuffer(1,pcm.byteLength/2,16000)
        clip.copyToChannel(Float32Array.from(new Int16Array(pcm),v=>v/32768),0)
        this.interrupt()
        const player=this.player=ctx.createBufferSource()
        player.buffer=clip
        player.connect(ctx.destination)
        player.onended=()=>{
          if(this.player!==player||this.closed)return
          player.disconnect()
          this.player=undefined
          this.status(this.listen?'listening':'speaking')
        }
        player.start()
        this.status('speaking')
      }
    }catch{this.unavailable()}
    finally{this.busy=false}
  }
  private accept(action:Command):void{
    const index=(['locate','repeat','progress','mute','stop'] as const).indexOf(action)
    if(index<0)return
    this.command=practiceVoicePhrases[this.language][index]
    if(action==='stop'){this.close();this.stop();return}
    if(action==='mute'){this.close();return}
    this.status('listening')
    if(action==='progress'||this.hint)this.pending=action==='progress'?'progress':'hint'
  }
  private unavailable=():void=>{if(!this.closed)this.close(true,'unsupported')}
  close(notify=true,phase:State='muted'):void{
    if(this.closed)return
    this.closed=true
    this.off()
    window.clearTimeout(this.timer)
    this.ready=false
    this.pending=undefined
    if(this.buffer)new Uint8Array(this.buffer).fill(0)
    this.buffer=undefined
    this.cancelStartup?.()
    if(this.worklet){
      this.worklet.onprocessorerror=null
      this.worklet.port.onmessage=null
      this.worklet.port.postMessage('close')
      this.worklet.port.close()
      this.worklet.disconnect()
    }
    this.source?.disconnect()
    this.stream?.getTracks().forEach(track=>{track.removeEventListener('ended',this.unavailable);track.stop()})
    this.interrupt()
    void this.context?.close().catch(()=>undefined)
    if(notify)void this.call('mute').catch(()=>undefined)
    this.report({phase,mic:false,command:this.command})
  }
}
