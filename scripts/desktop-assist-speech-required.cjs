'use strict'
const {execFileSync}=require('node:child_process')
const path=require('node:path')
const assert=require('node:assert/strict')
function synthesize(text) {
  const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const program=[
    "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'",
    'Add-Type -AssemblyName System.Speech',
    '$speaker=New-Object System.Speech.Synthesis.SpeechSynthesizer',
    "$voice=$speaker.GetInstalledVoices() | Where-Object {$_.VoiceInfo.Culture.Name -eq 'zh-CN'} | Select-Object -First 1",
    '$speaker.SelectVoice($voice.VoiceInfo.Name)',
    '$stream=New-Object IO.MemoryStream',
    '$format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)',
    '$speaker.SetOutputToAudioStream($stream,$format)',
    "$speaker.Speak([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())))",
    '$speaker.SetOutputToNull()',
    '$speaker.Dispose()',
    '[Console]::Write([Convert]::ToBase64String($stream.ToArray()))'
  ].join(';')
  const data=execFileSync(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',program],{
    windowsHide:true,timeout:15000,input:Buffer.from(text).toString('base64')+'\n',encoding:'utf8'
  })
  const pcm=Buffer.from(data,'base64')
  return pcm.buffer.slice(pcm.byteOffset,pcm.byteOffset+pcm.byteLength)
}
async function main(){
  const {offlineSpeech}=require('../src/main/desktop-assist/offline-speech.ts')
  const {desktopVoicePhrases}=require('../src/shared/desktop-assist-types.ts')
  const signal=new AbortController().signal
  const run=(pcm,mode='command')=>offlineSpeech({pcm,mode,language:'zh'},signal)
  const result={source:'Synthetic Chinese speech, memory PCM 16000/mono, no microphone',commands:[],failures:[]}
  for(const phrase of desktopVoicePhrases.zh) {
    const pcm=synthesize(phrase)
    const found=await run(pcm).catch(e=>({text:'',error:e.message}))
    if(phrase===found.text)result.commands.push(phrase)
    else result.failures.push([phrase,found])
  }
  const sample=synthesize('教我做')
  result.dictation=await run(sample,'dictate').catch(e=>({text:'',error:e.message}))
  await assert.rejects(run(new ArrayBuffer(32000)))
  await assert.rejects(run(new ArrayBuffer(1601)))
  await assert.rejects(run(new ArrayBuffer(320000)))
  await assert.rejects(offlineSpeech({mode:'invalid',language:'zh'},signal))
  const controller=new AbortController()
  const pending=offlineSpeech({mode:'command',language:'zh',pcm:sample},controller.signal)
  controller.abort()
  await assert.rejects(pending)
  result.cancelled=true
  result.rejectedSilence=true
  console.log(JSON.stringify(result,null,2))
  assert.equal(result.dictation.text,'教我做')
  assert.equal(result.failures.length,0)
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1})
module.exports={synthesize}
