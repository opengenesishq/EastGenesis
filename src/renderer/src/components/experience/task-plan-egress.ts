import type { SessionMeta, TaskPlanVersion } from '../../../../shared/types'

// Only the exact generated declarations are display templates. Manual versions,
// user text and the persisted strings covered by the approval digest stay intact.
const generated = new Map([
  ['已选 Provider：目标、必要资料与上游步骤结果', 'taskPlanUnboundMaterials'],
  ['已选 Provider：目标、必要项目上下文与上游步骤结果', 'taskPlanUnboundProject'],
  ['已选 Provider：当前目标要求、必要原成果与修改记录', 'taskPlanUnboundRevision']
])

export function planEgressText(
  line: string,
  plan: Pick<TaskPlanVersion, 'source'>,
  meta: Pick<SessionMeta, 'providerId' | 'taskStrategy' | 'routingScope' | 'model'>,
  t: (key: string) => string
): string {
  if (plan.source !== 'genesis' || meta.providerId !== '' || meta.taskStrategy !== 'plan' ||
      meta.routingScope !== 'global' || meta.model !== 'auto') return line
  const key = generated.get(line)
  return key ? t('taskPlanUnboundRecipient') + t(key) : line
}
