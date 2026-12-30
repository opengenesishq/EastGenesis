import { ipcRenderer } from 'electron'
import type { AgentDeskApi, ProjectTestActivity, ProjectTestDiscoveryResult, ProjectTestRunResult } from '../shared/types'
import { invokeAppFeature } from './app-feature'

const invokeProjectTest = <T>(action: string, sessionId: string, commandId?: string): Promise<T> =>
  invokeAppFeature<T>('project-test', action, sessionId, commandId)

export const projectTestApi: Pick<AgentDeskApi,
  'discoverProjectTests' | 'runProjectTest' | 'cancelProjectTest' | 'getProjectTestActivity' | 'onProjectTestActivity'
> = {
  discoverProjectTests: (sessionId) => invokeProjectTest<ProjectTestDiscoveryResult>('discover', sessionId),
  runProjectTest: (sessionId, commandId) => invokeProjectTest<ProjectTestRunResult>('run', sessionId, commandId),
  cancelProjectTest: (sessionId, requestId) => invokeProjectTest<boolean>('cancel', sessionId, requestId),
  getProjectTestActivity: (sessionId) => invokeProjectTest<ProjectTestActivity | null>('activity', sessionId),
  onProjectTestActivity: (cb, includeReviewChanges) => {
    const listener = (_event: Electron.IpcRendererEvent, activity: ProjectTestActivity) => {
      // Original subscribers understand only the command lifecycle.
      if (activity.phase !== 'stale' || includeReviewChanges === true) cb(activity)
    }
    ipcRenderer.on('project-test:activity', listener)
    return () => { ipcRenderer.removeListener('project-test:activity', listener) }
  }
}
