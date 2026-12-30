import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { buildMinimalSubprocessEnv } from '../security/subprocess-environment'
import type { LocalSpeechInput, LocalSpeechResult } from '../../shared/desktop-assist-types'
import { desktopVoicePhrases } from '../../shared/desktop-assist-types'

// The recognizer has no microphone, file name, network provider or action interface.
// Fixed commands navigate the preview only. The UI must separately confirm any choice.
const script = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
$job=ConvertFrom-Json -InputObject ([Console]::ReadLine())
Add-Type -AssemblyName System.Speech
$rec=[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
  Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $job.language } | Select-Object -First 1
if(!$rec) { [Console]::WriteLine('{"error":"language"}'); exit }
$engine=New-Object System.Speech.Recognition.SpeechRecognitionEngine($rec)
try {
  if($job.phrases) {
    $options=New-Object System.Speech.Recognition.Choices
    $options.Add([string[]]$job.phrases)
    $builder=New-Object System.Speech.Recognition.GrammarBuilder
    $builder.Culture=$rec.Culture
    $builder.Append($options)
    $engine.LoadGrammar((New-Object System.Speech.Recognition.Grammar($builder)))
  } else { $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar)) }
  $phrases=@()
  if($job.pcm) {
    $stream=New-Object IO.MemoryStream(,[Convert]::FromBase64String($job.pcm))
    $format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,
      [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
    $engine.SetInputToAudioStream($stream,$format)
    for($n=0;$n -lt 20;$n++) {
      $result=$engine.Recognize([TimeSpan]::FromSeconds(10))
      if(!$result) { break }
      $phrases+=@{text=$result.Text;confidence=$result.Confidence}
      if($job.phrases -or $stream.Position -eq $stream.Length -or $engine.AudioState -eq 'Stopped') {break}
    }
    $engine.SetInputToNull()
    $stream.Dispose()
  }
  [Console]::WriteLine((ConvertTo-Json -Compress -Depth 4 -InputObject @{culture=$rec.Culture.Name;phrases=$phrases}))
} finally { $engine.Dispose() }
`

export async function offlineSpeech(input:LocalSpeechInput, signal:AbortSignal):Promise<LocalSpeechResult> {
  if (process.platform!=='win32' || !input || !['command','dictate'].includes(input.mode) ||
      !['zh','en'].includes(input.language) || signal.aborted) throw new Error('本机语音不可用。')
  const { mode, language, pcm } = input
  const maxSeconds = mode==='command' ? 8 : 30
  if (pcm!==undefined && (!(pcm instanceof ArrayBuffer) || pcm.byteLength<3200 ||
    pcm.byteLength%2!==0 || pcm.byteLength>(maxSeconds+1)*32000)) throw new Error('录音格式或长度无效。')
  const zh=language==='zh'
  const commands=mode==='command'?desktopVoicePhrases[language]:undefined
  const request=JSON.stringify({ language, phrases:commands, pcm:pcm?Buffer.from(pcm).toString('base64'):undefined })
  const unavailable=zh?'本机语音不可用。请检查 Windows 语音语言包，或改用文字。':'Check the Windows speech language pack or type instead.'
  const missed=zh?'没有听清，请重新录音或用文字输入。':'No clear speech. Record again or type instead.'
  const output=await new Promise<string>((resolve,reject)=>{
    const exe=join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    const worker=spawn(exe,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{
      windowsHide:true,stdio:'pipe',env:buildMinimalSubprocessEnv()
    })
    let data=''
    let ended=false
    const finish=(ok=false):void=>{
      if(ended)return
      ended=true
      signal.removeEventListener('abort',cancel)
      clearTimeout(timer)
      if (worker.exitCode===null) worker.kill()
      if(ok && !signal.aborted && data)resolve(data)
      else reject(new Error(unavailable))
    }
    const cancel=():void=>finish()
    const timer=setTimeout(cancel,18000)
    signal.addEventListener('abort',cancel,{once:true})
    worker.on('error',cancel)
    worker.stdin.on('error',cancel)
    worker.stderr.resume()
    worker.stdout.setEncoding('utf8').on('data',(raw:string)=>{
      data+=raw
      if(data.length>16384)cancel()
    })
    worker.on('close',code=>finish(code===0))
    worker.stdin.end(request+'\n','utf8')
  })
  let result: {culture?:string;phrases?:Array<{text:string;confidence:number}>}
  try { result=JSON.parse(output) } catch { throw new Error(unavailable) }
  if (!result.culture?.startsWith(language+'-') || !Array.isArray(result.phrases)) throw new Error(unavailable)
  if (!pcm) return { culture:result.culture, text:'', maxSeconds }
  const text=result.phrases.map(p=>p.text).join(zh?'':' ').replace(/[\p{Cc}\p{Cf}]/gu,' ').trim()
  const confidence=result.phrases[0]?.confidence
  if (!text || text.length>4000 || (commands && (result.phrases.length!==1 ||
    !commands.some(command=>command===text) || !Number.isFinite(confidence) || confidence<0.55))) throw new Error(missed)
  return { culture:result.culture, text, maxSeconds }
}
