import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { buildMinimalSubprocessEnv } from '../security/subprocess-environment'
import { practiceCue, practiceProgress, practiceVoicePhrases, type PracticeVoiceAction, practiceVoiceAction } from '../../shared/desktop-practice-guide'
import type { PracticePosition, ChecklistGoal, ChecklistMark } from '../../shared/desktop-assist-types'

// The child never opens a default input, speaker or audio file. Both the grammar
// and the spoken phrases are application literals. No text from the target,
// clipboard, transcript or model can become an utterance or command.
const engine = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
$cfg=ConvertFrom-Json -InputObject ([Console]::ReadLine())
Add-Type -AssemblyName System.Speech
$format=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,
  [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
$voice=$null
$listener=$null
try {
  try {
    $voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
    $installed=$voice.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $cfg.lang } | Select-Object -First 1
    if(!$installed) {throw 'voice'}
    $voice.SelectVoice($installed.VoiceInfo.Name)
    $voice.SetOutputToNull()
    $voice.Rate=1
  } catch {if($voice){$voice.Dispose()}; $voice=$null}
  if($cfg.listen) {
    try {
      $rec=[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() |
        Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $cfg.lang } | Select-Object -First 1
      if(!$rec){throw 'speech'}
      $listener=New-Object System.Speech.Recognition.SpeechRecognitionEngine($rec)
      $choices=New-Object System.Speech.Recognition.Choices
      $choices.Add([string[]]$cfg.words)
      $builder=New-Object System.Speech.Recognition.GrammarBuilder
      $builder.Culture=$rec.Culture
      $builder.Append($choices)
      $listener.LoadGrammar((New-Object System.Speech.Recognition.Grammar($builder)))
    } catch {if($listener){$listener.Dispose()}; $listener=$null}
  }
  [Console]::WriteLine((ConvertTo-Json -Compress -InputObject @{speak=($null -ne $voice);listen=($null -ne $listener)}))
  [Console]::Out.Flush()
  while($null -ne ($line=[Console]::ReadLine())) {
    $job=ConvertFrom-Json -InputObject $line
    if($job.say -and $voice) {
      $stream=New-Object IO.MemoryStream
      try {
        $voice.SetOutputToAudioStream($stream,$format)
        $voice.Speak([string]$job.say)
        $bytes=[Convert]::ToBase64String($stream.ToArray())
      } finally { $voice.SetOutputToNull(); $stream.Dispose() }
      [Console]::WriteLine((ConvertTo-Json -Compress -InputObject @{pcm=$bytes}))
    } elseif($job.audio -and $listener) {
      $stream=New-Object IO.MemoryStream(,[Convert]::FromBase64String($job.audio))
      try {
        $listener.SetInputToAudioStream($stream,$format)
        $res=$listener.Recognize([TimeSpan]::FromSeconds(5))
        $answer=@{text='';confidence=0}
        if($res){$answer=@{text=$res.Text;confidence=$res.Confidence}}
      } finally {$listener.SetInputToNull(); $stream.Dispose()}
      [Console]::WriteLine((ConvertTo-Json -Compress -InputObject $answer))
    } else { [Console]::WriteLine('{}') }
    [Console]::Out.Flush()
    $line=$job=$bytes=$stream=$res=$answer=$null
  }
} finally { if($voice){$voice.Dispose()}; if($listener){$listener.Dispose()} }
`
interface VoiceReply { speak?:boolean; listen?:boolean; text?:string; confidence?:number; pcm?:string }
interface Pending { resolve(value:VoiceReply):void; reject(error:Error):void; timer:NodeJS.Timeout }

export type PracticeUtterance =
  | {kind:'progress'; count:number; total:number}
  | {kind:'hint'; position:PracticePosition; goal:ChecklistGoal; mark:ChecklistMark}

export class PracticeAudio {
  private readonly child:ChildProcessWithoutNullStreams
  private pending?:Pending
  private buffer=''
  private closed=false
  readonly ready:Promise<{speak:boolean;listen:boolean}>

  constructor(readonly language:'zh'|'en', readonly listen:boolean,private readonly unavailable?:()=>void) {
    if(process.platform!=='win32'||!['zh','en'].includes(language)||typeof listen!=='boolean')throw new Error('语音不可用。')
    this.child=spawn(join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoLogo','-NoProfile','-NonInteractive','-Command',engine],{windowsHide:true,stdio:'pipe',env:buildMinimalSubprocessEnv()})
    this.child.on('error',this.lost)
    this.child.stdin.on('error',this.lost)
    this.child.stderr.resume()
    this.child.on('exit',this.lost)
    this.child.stdout.setEncoding('utf8').on('data',(data:string)=>{
      this.buffer+=data
      if(!this.pending||this.buffer.length>500_000)return this.lost()
      if(!this.buffer.includes('\n'))return
      try {
        const value=JSON.parse(this.buffer)
        if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('reply')
        this.buffer=''
        const task=this.pending
        clearTimeout(task.timer)
        this.pending=undefined
        task.resolve(value)
      } catch { this.lost() }
    })
    this.ready=this.exchange({lang:language,listen,words:listen?practiceVoicePhrases[language]:[]})
      .then(result=>({speak:result.speak===true,listen:listen&&result.listen===true}))
    // An owner can close the practice while the grammar is still being built.
    void this.ready.catch(()=>undefined)
  }
  private lost=():void=>{
    if(this.closed)return
    this.close()
    this.unavailable?.()
  }
  close():void {
    if(this.closed)return
    this.closed=true
    this.buffer=''
    if(this.pending){
      clearTimeout(this.pending.timer)
      this.pending.reject(new Error('本机语音已停止。'))
      this.pending=undefined
    }
    this.child.stdin.destroy()
    if(this.child.exitCode===null)this.child.kill()
  }
  private exchange(input:object):Promise<VoiceReply> {
    if(this.closed||this.pending)return Promise.reject(new Error('本机语音未就绪。'))
    return new Promise((resolve,reject)=>{
      this.pending={resolve,reject,timer:setTimeout(this.lost,8000)}
      this.child.stdin.write(JSON.stringify(input)+'\n','utf8')
    })
  }
  async speak(input:PracticeUtterance):Promise<ArrayBuffer> {
    if(!(await this.ready).speak)throw new Error('未安装语音。')
    const zh=this.language==='zh'
    const say=input.kind==='progress'?practiceProgress(input.count,input.total,zh):
      practiceCue(input.position,input.goal,input.mark,zh)
    const {pcm}=await this.exchange({say})
    if(!pcm||typeof pcm!=='string'||!/^[a-z0-9+/]+=*$/i.test(pcm))throw new Error('没有收到语音。')
    const bytes=Buffer.from(pcm,'base64')
    if(bytes.byteLength%2||bytes.byteLength<1600||bytes.byteLength>320_000)throw new Error('语音长度无效。')
    return new Uint8Array(bytes).buffer
  }
  async hear(pcm:ArrayBuffer):Promise<PracticeVoiceAction|undefined> {
    if(!(pcm instanceof ArrayBuffer)||pcm.byteLength<6400||pcm.byteLength%2||pcm.byteLength>160000||
      !(await this.ready).listen)throw new Error('口令不可用。')
    const {text,confidence}=await this.exchange({audio:Buffer.from(pcm).toString('base64')})
    if(typeof text!=='string'||typeof confidence!=='number'||!Number.isFinite(confidence)||confidence<0.60||confidence>1)return
    return practiceVoiceAction(this.language,text)
  }
}
