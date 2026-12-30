import { ipcRenderer } from 'electron'
import type { KnowledgeApi } from '../shared/knowledge-types'

export const knowledgeApi: KnowledgeApi = {
  knowledgeStore: (sessionId, docs) => ipcRenderer.invoke('knowledge:store', sessionId, docs),
  knowledgeAsk: (sessionId, query, options) => ipcRenderer.invoke('knowledge:ask', sessionId, query, options),
  knowledgeClear: (sessionId) => ipcRenderer.invoke('knowledge:clear', sessionId)
}
