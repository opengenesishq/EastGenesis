'use strict'
// Real Windows recognizer and synthesizer, generated PCM only. No playback,
// default source, microphone, external speech service or saved audio file.
const assert=require('node:assert/strict')
require('tsx/cjs')
const {PracticeAudio}=require('../src/main/desktop-assist/practice-audio.ts')
const {practiceVoicePhrases,practiceVoiceAction,practiceCue,practiceArea,practicePosition,practiceProgress}=
  require('../src/shared/desktop-practice-guide.ts')
const {synthesize}=require('./desktop-assist-speech-required.cjs')
async function main(){
  const input=new PracticeAudio('zh',true)
  const report={synthetic:true,noDevices:true,samples:[],commands:[],negative:0}
  try {
    assert.deepEqual(await input.ready,{speak:true,listen:true})
    const expected=['locate','repeat','progress','mute','stop']
    const actions=['on','off','selected','unselected','up','down']
    for(let i=0;i<5;i++){
      const utterance=practiceVoicePhrases.zh[i]
      const audio=synthesize(utterance)
      const start=performance.now()
      const name=await input.hear(audio)
      report.commands.push({utterance,action:name||null,ms:Math.round(performance.now()-start)})
      assert.equal(practiceVoiceAction('en',practiceVoicePhrases.en[i]),expected[i])
      const buffer=await input.speak({kind:'hint',position:{column:i,row:1},mark:i===1?'reverted':'pending',goal:actions[i]})
      assert(new Int16Array(buffer).some(n=>Math.abs(n)>1024))
      report.samples.push(buffer.byteLength/32000)
    }
    const voice=await input.speak({kind:'progress',count:2,total:4})
    assert(new Int16Array(voice).some(n=>Math.abs(n)>1024))
    assert.equal(await input.hear(new ArrayBuffer(32000)),undefined)
    for(const invalid of [null,'wait',new ArrayBuffer(2),new ArrayBuffer(8001),new ArrayBuffer(160002)]){
      await assert.rejects(input.hear(invalid));report.negative++
    }
    for(const invalid of [null,'a',{},[],{column:5,row:1},{column:1,row:-1},{row:1,column:2,extra:1},{row:1,column:1.3}]){
      assert.throws(()=>practicePosition(invalid));report.negative++
    }
    for(const invalid of ['approve','同意','点击按钮','保存','停止练习然后发送']){
      assert.equal(practiceVoiceAction('zh',invalid),undefined);report.negative++
    }
    for(const count of [-1,1.4,8])assert.throws(()=>practiceProgress(count,6,true))
    assert.throws(()=>practiceCue({column:0,row:2},'toString','pending',true))
    assert.equal(practiceArea({column:0,row:4},true),'左下方')
    assert.equal(practiceArea({column:2,row:2},false),'center')
    assert.deepEqual(report.commands.map(c=>c.action),expected)
    const pending=input.speak({kind:'progress',count:1,total:3})
    input.close()
    await assert.rejects(pending)
    const english=new PracticeAudio('en',false)
    try {
      const caps=await english.ready
      report.english=caps
      assert.equal(caps.listen,false)
      await assert.rejects(english.hear(new ArrayBuffer(32000)))
      if(caps.speak) assert(new Int16Array(await english.speak({kind:'hint',goal:'down',position:{column:4,row:2},mark:'opposite'})).some(n=>Math.abs(n)>512))
    }finally{english.close()}
    report.passed=true
  }finally{
    input.close()
    console.log(JSON.stringify(report))
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
