'use strict'
const {synthesize}=require('./desktop-assist-speech-required.cjs')
const {click,element}=require('./session-restart-loopback-required.cjs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {setTimeout:pause}=require('node:timers/promises')

async function syntheticStream(page,text) {
  const data=Buffer.from(synthesize(text)).toString('base64')
  // Replace the only capture entry point BEFORE the first recorder is opened.
  // No default source and no output speaker are connected to this Web Audio graph.
  await page.evaluate(async input=>{
    const raw=Uint8Array.from(atob(input),c=>c.charCodeAt(0))
    const samples=Int16Array.from(new Int16Array(raw.buffer),x=>x)
    const source=async function syntheticOnly(){
      const context=new AudioContext({sampleRate:48000})
      const dest=context.createMediaStreamDestination()
      const clip=context.createBuffer(1,samples.length,16000)
      clip.copyToChannel(Float32Array.from(samples,n=>n/32768),0)
      const player=context.createBufferSource()
      player.buffer=clip
      player.connect(dest)
      window.voiceDemo={context,player,track:dest.stream.getAudioTracks()[0],time:clip.duration}
      return dest.stream
    }
    if(!navigator.mediaDevices)throw Error('Missing media API')
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:source,configurable:true})
    if(navigator.mediaDevices.getUserMedia!==source)throw Error('No synthetic stream')
  },data)
}
async function mediaTest(page,result,dir){
  for(const mode of ['command','dictate']){
    const instruction='[data-assist-instruction]'
    const text=mode==='command'?'下一个控件':'教我做'
    result.stage='synthetic-'+mode
    const previous=await page.$eval(instruction,n=>n.value)
    await page.select('[data-assist-voice-mode]',mode)
    await syntheticStream(page,text)
    const voice='.desktop-assist-shell [data-voice-'
    await click(page,voice+'start]')
    const state=async (phase)=>{
      await page.waitForFunction(phase=>document.querySelector('[data-voice-phase="'+phase+'"],.voice-draft-panel [role="alert"]'),{timeout:21000,polling:100},phase)
      const error=await page.evaluate(()=>document.querySelector('.voice-draft-panel [role="alert"]')?.textContent)
      if(error)throw Error(error)
    }
    await state('recording')
    assert(await page.$eval('[data-assist-start]',b=>b.disabled))
    const seconds=await page.evaluate(async()=>{
      const {context,player,time}=window.voiceDemo
      await context.resume()
      player.start(context.currentTime+0.25)
      return time
    })
    await pause(1000*seconds+700)
    await click(page,voice+'stop]')
    await state('ready')
    assert.equal(await page.evaluate(async()=>{
      await window.voiceDemo.context.close()
      return window.voiceDemo.track.readyState
    }),'ended')
    await click(page,voice+'transcribe]')
    await state('preview')
    const preview=await page.$eval('[data-voice-preview]',n=>n.value)
    result[mode]={text,preview,stopped:true}
    assert.equal(await page.$eval(instruction,n=>n.value),previous)
    assert.equal(result.posts.length,0)
    if(dir)await page.screenshot({path:path.join(dir,mode+'.png')})
    assert.equal(preview,text)
    await click(page,voice+'insert]')
    await element(page,'[data-assist-voice-mode]:not(:disabled)')
    if(mode==='command') {
      assert(await page.$eval('[data-assist-ref="1.5"]',n=>n.getAttribute('aria-pressed')==='true'))
      assert.equal(await page.$eval(instruction,n=>n.value),previous)
    } else assert.equal(await page.$eval(instruction,n=>n.value),previous+'\n'+text)
    assert(!await page.$eval('[data-assist-review]',n=>n.checked))
    assert(await page.$eval('[data-assist-start]',n=>n.disabled))
  }
  await syntheticStream(page,'标出位置')
  await click(page,'.desktop-assist-shell [data-voice-start]')
  await element(page,'.desktop-assist-shell [data-voice-stop]')
  await click(page,'.desktop-assist-shell [data-voice-close]')
  await page.waitForFunction(()=>window.voiceDemo.track.readyState==='ended',{timeout:3000,polling:80})
  await page.evaluate(()=>window.voiceDemo.context.close())
  result.closedTrack=true
  assert.equal(result.posts.length,0)
  assert.equal(await page.evaluate(()=>window.desktopUpdates.length),0)
}
module.exports={mediaTest}
