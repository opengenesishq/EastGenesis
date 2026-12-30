/** Local display guidance. Never put provider output or tool errors in a public graph label. */
export type TaskDagRecoveryHint = 'confirming-stop' | 'reconcile' | 'stopped'

export function isTaskDagRecoveryHint(value: unknown): value is TaskDagRecoveryHint {
  return value === 'confirming-stop' || value === 'reconcile' || value === 'stopped'
}

export function taskDagRecoveryNotice(hint: TaskDagRecoveryHint, zh: boolean): string {
  switch (hint) {
    case 'confirming-stop':
      return zh ? '等待停止确认。请在恢复中心核对原操作，暂勿重发。'
        : 'Waiting for stop confirmation. Check the original action in Recovery before resending.'
    case 'reconcile':
      return zh ? '未自动重试。请在恢复中心核对操作和费用，再回到规划创建新版本并重新审批。'
        : 'No automatic retry. Check actions and charges in Recovery, then create and approve a new version in Plan.'
    case 'stopped':
      return zh ? '已停止，不会自动重试。如需继续，请核对原结果，再回到规划创建新版本并重新审批。'
        : 'Stopped. No automatic retry. To continue, check the original result, then create and approve a new version in Plan.'
  }
}
