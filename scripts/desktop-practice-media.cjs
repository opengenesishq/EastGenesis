'use strict'
// The native recognizer, UIA read path, IPC, renderer and processor are real.
// The only source is synthesized speech. No default capture or output device.
// The Chromium launch flags provide a second layer if instrumentation fails.
const assert=require('node:assert/strict')
const {setTimeout:pause}=require('node:timers/promises')
const path=require('node:path')
const {synthesize}=require('./desktop-assist-speech-required.cjs')
const {click,element}=require('./session-restart-loopback-required.cjs')
const audioModes=['voice','voice-stop','voice-speak','voice-denied','voice-late','voice-revoke','voice-rename',
  'voice-hud','voice-hidden','voice-native-hide','voice-lost','voice-error','voice-rate','voice-expiry','voice-language','voice-complete']
const wait={polling:40,timeout:12000}
async function install(page,mode){
  const streamOnly=await page.evaluate(mode=>{
    const Native=window.AudioContext
    const d=window.labVoice={calls:0,output:0,stopped:0,contexts:[],attempts:0,lastEnd:null}
    const connect=AudioNode.prototype.connect
    const stop=AudioBufferSourceNode.prototype.stop
    const mute=new WeakMap()
    const unsafe=()=>{
      d.attempts++
      throw Error('Default audio destination blocked')
    }
    const local=function(target,...rest){
      if(target instanceof AudioDestinationNode){
        const ctx=this.context
        if(!(this instanceof AudioBufferSourceNode)||!mute.has(ctx))return unsafe()
        d.output++
        d.lastPlayback=performance.now()
        d.duration=this.buffer.duration
        this.labPlaying=true
        this.addEventListener('ended',()=>{this.labPlaying=false})
        return connect.call(this,mute.get(ctx),...rest)
      }
      return connect.call(this,target,...rest)
    }
    AudioNode.prototype.connect=local
    AudioBufferSourceNode.prototype.stop=function(...args){
      if(this.labPlaying){d.stopped++;d.interrupt=performance.now()}
      return stop.apply(this,args)
    }
    class SilentContext extends Native{
      constructor(opts={}){
        super({...opts,sampleRate:mode==='voice-rate'?48000:opts.sampleRate,sinkId:{type:'none'}})
        d.contexts.push(this)
        mute.set(this,this.createMediaStreamDestination())
        if(mode==='voice-error'){
          Object.defineProperty(this.audioWorklet,'addModule',{value:async()=>{throw Error('Test processor unavailable')}})
        }
      }
    }
    const synthetic=async constraints=>{
      d.calls++
      if(mode==='voice-denied')throw new DOMException('Denied by test','NotAllowedError')
      if(constraints.video!==false||constraints.audio?.channelCount!==1||!constraints.audio?.echoCancellation)throw Error('Unexpected input')
      const ctx=d.generator=new Native({sampleRate:48000,sinkId:{type:'none'}})
      const dest=ctx.createMediaStreamDestination()
      d.track=dest.stream.getAudioTracks()[0]
      d.feed=async base64=>{
        const pcm=Uint8Array.from(atob(base64),c=>c.charCodeAt(0))
        const data=new Int16Array(pcm.buffer)
        const clip=ctx.createBuffer(1,data.length,16000)
        clip.copyToChannel(Float32Array.from(data,n=>n/32768),0)
        const source=ctx.createBufferSource()
        source.buffer=clip
        source.connect(dest)
        await ctx.resume()
        d.start=performance.now()
        d.length=clip.duration
        source.start()
      }
      if(mode==='voice-late')await new Promise(resolve=>{d.grant=resolve})
      return dest.stream
    }
    if(!navigator.mediaDevices||!window.AudioWorkletNode||!window.isSecureContext)return false
    window.AudioContext=SilentContext
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:synthetic})
    window.agentDesk.onPracticeAudioEnd(id=>{d.lastEnd=id})
    window.agentDesk.onDesktopChecklistStop(()=>{d.stopNotice=true})
    return navigator.mediaDevices.getUserMedia===synthetic&&window.AudioContext===SilentContext&&AudioNode.prototype.connect===local
  },mode)
  assert(streamOnly,'Synthetic source or silent destination unavailable')
  assert(!await page.$eval('[data-practice-speak]',node=>node.checked))
  assert(!await page.$('[data-practice-listen]'))
  await click(page,'[data-practice-speak]')
  assert(!await page.$eval('[data-practice-listen]',node=>node.checked))
  if(mode!=='voice-speak')await click(page,'[data-practice-listen]')
  assert.equal(await page.evaluate(()=>window.labVoice.calls),0)
}
async function estimate(page){
  return page.evaluate(()=>{
    const d=window.labVoice
    return {calls:d.calls,output:d.output,stopped:d.stopped,attempts:d.attempts,
      track:d.track?.readyState,contexts:d.contexts.map(c=>c.state),endNotice:!!d.lastEnd,stopNotice:!!d.stopNotice,
      practice:document.querySelector('[data-checklist-state]')?.getAttribute('data-checklist-state'),
      status:document.querySelector('[data-practice-audio]')?.getAttribute('data-practice-audio')}
  })
}
const words=new Map()
async function send(page,word){
  if(!words.has(word))words.set(word,Buffer.from(synthesize(word)).toString('base64'))
  await page.evaluate(base64=>window.labVoice.feed(base64),words.get(word))
}
async function exercise({mode,page,hud,r,dir,pick,bridge,target,view,fixture,clickOwn,child}){
  const failAudio=['voice-rate','voice-error','voice-denied'].includes(mode)
  const tim=performance.now()
  r.stage='voice-ready'
  if(failAudio){
    await element(page,'[data-practice-audio=unsupported][data-live=false]')
    assert.equal((await estimate(page)).calls,mode==='voice-denied'?1:0)
    assert.equal((await estimate(page)).output,0)
    await hud.waitForFunction(()=>!document.getElementById('mic').textContent,wait)
    assert(await page.$('[data-checklist-state=watching] [data-practice-next]'))
    await click(page,'[data-checklist-stop]')
  }else if(mode==='voice-late'){
    await page.waitForFunction(()=>!!window.labVoice.grant,wait)
    await click(page,'[data-checklist-stop]')
    await element(page,'[data-checklist-state=cancelled]')
    await page.evaluate(()=>window.labVoice.grant())
  }else{
    await page.waitForFunction(()=>window.labVoice.output>0||document.querySelector('[data-practice-audio=unsupported]'),wait)
    assert((await estimate(page)).output>0,'Local prompts unavailable')
    r.readyMs=Math.round(performance.now()-tim)
    if(mode==='voice-speak'){
      assert.equal((await estimate(page)).calls,0)
      assert.equal(await hud.$eval('#mic',n=>n.textContent),'')
      await click(page,'[data-practice-repeat]')
      await page.waitForFunction(()=>window.labVoice.output>=2,wait)
      await click(page,'[data-practice-mute]')
      await element(page,'[data-practice-audio=muted]')
      await click(page,'[data-checklist-stop]')
    }else{
      await element(page,'[data-practice-audio][data-live=true]')
      await hud.waitForFunction(()=>document.getElementById('mic')?.textContent.includes('麦克风'),wait)
      assert.equal((await estimate(page)).calls,1)
      r.stage=mode
      if(mode==='voice'){
        r.commands=[]
        for(const word of ['提示位置','再说一遍','报告进度','关闭语音']){
          if(!words.has(word))words.set(word,Buffer.from(synthesize(word)).toString('base64'))
          const out=(await estimate(page)).output
          if(!r.commands.length){
            await hud.screenshot({path:path.join(dir,'listening.png')})
            await click(page,'[data-practice-repeat]')
            await page.waitForFunction(n=>window.labVoice.output>n,wait,out)
          }
          const next=(await estimate(page)).output
          r.stage='command-'+word
          await send(page,word)
          await page.waitForFunction(word=>document.querySelector('[data-practice-audio]')?.innerText?.includes('“'+word+'”'),wait,word)
          const receipt=await page.evaluate(()=>{
            const d=window.labVoice
            return {heardMs:Math.round(performance.now()-d.start),interruptMs:d.interrupt>d.start?Math.round(d.interrupt-d.start):null,clipMs:Math.round(d.length*1000)}
          })
          r.commands.push({word,...receipt})
          if(r.commands.length===1){
            assert(receipt.interruptMs!==null&&receipt.interruptMs<receipt.clipMs,'Did not interrupt playback during the first command')
            await page.screenshot({path:path.join(dir,'heard.png')})
          }
          if(word!=='关闭语音')await page.waitForFunction(n=>window.labVoice.output>n,wait,next)
          assert.deepEqual(fixture.received,['ready'])
        }
        await element(page,'[data-practice-audio=muted][data-live=false]')
        await hud.waitForFunction(()=>document.getElementById('mic').textContent==='',wait)
        assert(await page.$('[data-checklist-state=watching]'))
        await click(page,'[data-checklist-stop]')
      }else if(mode==='voice-stop'){
        await send(page,'停止练习')
        await element(page,'[data-checklist-state=cancelled]')
        assert.equal((await estimate(page)).stopNotice,true)
      }else if(mode==='voice-revoke'||mode==='voice-language'){
        await page.evaluate(language=>window.agentDesk.updateSettings(language?{language:'en'}:{guiAutomationEnabled:false}),mode==='voice-language')
        await element(page,'[data-checklist-state=unavailable]')
      }else if(mode==='voice-rename'){
        await assert.rejects(bridge.act(target,view.version,pick('Change page').key,'invoke'))
        await element(page,'[data-checklist-state=unavailable]')
        assert.deepEqual(fixture.received,['ready','renamed'])
      }else if(mode==='voice-hud'){
        const pos=await hud.$eval('#stop',b=>{const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})
        await hud.mouse.click(...pos)
        await element(page,'[data-checklist-state=cancelled]')
      }else if(mode==='voice-native-hide'){
        const hidden=new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error('Missing native visibility result')),3500)
          child.once('message',state=>{clearTimeout(timer);resolve(state)})
        })
        child.send('hide-fixture-owner')
        assert.equal(await hidden,'fixture-owner-hidden')
        await element(page,'[data-checklist-state=cancelled]')
        assert.equal((await estimate(page)).stopNotice,true)
        r.nativeHide=true
        r.documentHidden=await page.evaluate(()=>document.hidden)
      }else if(mode==='voice-hidden'){
        await page.evaluate(()=>{
          Object.defineProperty(document,'hidden',{get:()=>true,configurable:true})
          document.dispatchEvent(new Event('visibilitychange'))
        })
        await element(page,'[data-checklist-state=cancelled]')
        r.syntheticVisibility=true
      }else if(mode==='voice-lost'){
        await page.evaluate(()=>window.labVoice.track.dispatchEvent(new Event('ended')))
        await element(page,'[data-practice-audio=unsupported][data-live=false]')
        await hud.waitForFunction(()=>document.getElementById('mic').textContent==='',wait)
        await click(page,'[data-checklist-stop]')
      }else if(mode==='voice-complete'){
        await clickOwn('Offline copy')
        await page.waitForFunction(()=>window.labVoice.output>=2,wait)
        await clickOwn('Show grid')
        await element(page,'[data-checklist-state=complete]')
        assert.deepEqual(fixture.received,['ready','toggled|True','second|False'])
      }else if(mode==='voice-expiry'){
        await page.waitForFunction(()=>document.querySelector('[data-checklist-state=timeout]'),{timeout:97000,polling:120})
        r.liveMs=Math.round(performance.now()-tim-r.readyMs)
        assert(r.liveMs>76000&&r.liveMs<=91000)
      }else throw Error('Unsupported test mode')
    }
  }
  r.stage='voice-release'
  await page.waitForFunction(()=>{
    const d=window.labVoice
    return (!d.track||d.track.readyState==='ended')&&d.contexts.every(c=>c.state==='closed')
  },wait)
  await page.waitForFunction(()=>!!window.labVoice.lastEnd,wait)
  r.audio=await estimate(page)
  assert.equal(r.audio.attempts,0)
  assert.equal(r.audio.contexts.length,1)
  if(!['voice-rename','voice-complete'].includes(mode))assert.deepEqual(fixture.received,['ready'])
  r.closedRejected=await page.evaluate(async()=>{
    const d=window.labVoice
    await d.generator?.close()
    if(!d.lastEnd)return 'no-id'
    const attempt=action=>window.agentDesk.desktopPracticeAudio({id:d.lastEnd,action,...(action==='command'?{pcm:new ArrayBuffer(32000)}:{})})
      .then(()=>false,()=>true)
    return (await Promise.all(['command','live','progress','hint','ready'].map(attempt))).every(Boolean)
  })
  assert.equal(r.closedRejected,true)
}
module.exports={audioModes,install,exercise,estimate}
