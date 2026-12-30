import type { DesktopAssistApi, LocalSpeechInput } from '../../../../shared/desktop-assist-types'
import type { VoiceDraftApi, VoiceInputPreparation } from '../../../../shared/voice-input-types'

/** Resample a recording in renderer memory. No speaker or microphone is opened here. */
async function mono16(buffer:ArrayBuffer, seconds:number):Promise<ArrayBuffer> {
  const decode = new OfflineAudioContext(1,1,16000)
  const source = await decode.decodeAudioData(buffer)
  if (!source.duration || source.duration > seconds + 1) throw new Error('请缩短录音后再试。')
  const mix = new OfflineAudioContext(1, Math.ceil(source.duration * 16000), 16000)
  const player = mix.createBufferSource()
  player.buffer = source
  player.connect(mix.destination)
  player.start(0)
  const samples = (await mix.startRendering()).getChannelData(0)
  const output = new Int16Array(samples.length)
  for(let i=0;i<output.length;i++)output[i]=Math.round(Math.max(-1,Math.min(1,samples[i]))*32767)
  return output.buffer
}

export function localVoiceAdapter(api: DesktopAssistApi & VoiceDraftApi, mode:LocalSpeechInput['mode'], language:'zh'|'en'):VoiceDraftApi {
  let current:VoiceInputPreparation|undefined
  const zh=language==='zh'
  const expired=zh?'录音准备已过期，请重新录音。':'Recording expired. Please record again.'
  return {
    async prepareVoiceInput(contextId) {
      const info=await api.recognizeDesktopSpeech({mode,language})
      current={
        contextId, preparationId:crypto.randomUUID(), providerName:zh?'Windows 本机识别':'Windows offline',
        model:info.culture, maxBytes:20*1024*1024, maxDurationMs:info.maxSeconds*1000, expiresAt:Date.now()+300000
      }
      return current
    },
    requestVoiceMicrophonePermission:()=>api.requestVoiceMicrophonePermission(),
    async transcribeVoiceInput(input) {
      const active=current
      if(!active || input.preparationId!==active.preparationId || Date.now()>active.expiresAt) throw new Error(expired)
      const pcm=await mono16(input.audio,active.maxDurationMs/1000)
      if(current!==active)throw new Error(expired)
      const {text}=await api.recognizeDesktopSpeech({mode,language,pcm})
      if(current!==active)throw new Error(expired)
      return {contextId:active.contextId,requestId:input.requestId,text,providerName:active.providerName,
        model:active.model,durationMs:input.durationMs,costStatus:'local'}
    },
    async cancelVoiceInput(id) {
      if(current?.preparationId===id){
        current=undefined
        await api.cancelDesktopSpeech()
      }
    }
  }
}
