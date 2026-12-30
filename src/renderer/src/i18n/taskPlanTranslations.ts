export const TASK_PLAN_TRANSLATIONS = {
  taskStrategy: { zh: '任务策略', en: 'Task strategy' },
  taskStrategyView: { zh: '查看', en: 'View' },
  taskStrategyPlan: { zh: '规划', en: 'Plan' },
  taskStrategyExecute: { zh: '执行', en: 'Execute' },
  taskStrategyViewDescription: {
    zh: '只读取和分析，不修改工作区或外部系统',
    en: 'Read and analyze without changing the workspace or external systems'
  },
  taskStrategyPlanDescription: {
    zh: '先生成可审查计划，切换到执行前不运行步骤',
    en: 'Create a reviewable plan without running steps until Execute is selected'
  },
  taskStrategyExecuteDescription: {
    zh: '在权限、预算和 Effect 对账约束下完成任务',
    en: 'Complete the task under permission, budget, and Effect controls'
  },
  taskPlanTitle: { zh: '执行计划', en: 'Execution plan' },
  taskPlanNotCreated: { zh: '未创建', en: 'Not created' },
  taskPlanPending: { zh: '待批准', en: 'Pending approval' },
  taskPlanApproved: { zh: '已批准', en: 'Approved' },
  taskPlanExecuting: { zh: '执行中', en: 'Running' },
  taskPlanWaiting: { zh: '等待执行', en: 'Queued' },
  taskPlanExecutionComplete: { zh: '执行完成', en: 'Completed' },
  taskPlanExecutionFailed: { zh: '执行失败', en: 'Failed' },
  taskPlanCanonicalProjection: { zh: '已同步到 Project', en: 'Synced to Project' },
  taskPlanConversationProjection: {
    zh: '计划仅保存在对话中 · 未绑定 Project',
    en: 'Plan saved in conversation only · No Project linked'
  },
  taskPlanExpand: { zh: '展开计划', en: 'Expand plan' },
  taskPlanCollapse: { zh: '收起计划', en: 'Collapse plan' },
  taskPlanObjective: { zh: '目标', en: 'Objective' },
  taskPlanCurrentGoal: { zh: '当前目标', en: 'Current goal' },
  taskPlanPlannedGoal: { zh: '计划目标', en: 'Plan objective' },
  taskPlanGoalOutput: { zh: '目标与交付物', en: 'Objective and deliverable' },
  taskPlanPlannedOutput: { zh: '计划目标与交付物', en: 'Plan objective and deliverable' },
  taskPlanSteps: { zh: '步骤', en: 'Steps' },
  taskPlanAddStep: { zh: '添加步骤', en: 'Add step' },
  taskPlanRemoveStep: { zh: '删除步骤', en: 'Remove step' },
  taskPlanStepId: { zh: '步骤 ID', en: 'Step ID' },
  taskPlanStepTitle: { zh: '步骤标题', en: 'Step title' },
  taskPlanStepDescription: { zh: '步骤说明', en: 'Step description' },
  taskPlanStepArtifacts: { zh: '步骤预期产物', en: 'Step artifacts' },
  taskPlanStepDataEgress: { zh: '步骤数据外发', en: 'Step data egress' },
  taskPlanStepRisk: { zh: '步骤风险', en: 'Step risk' },
  taskPlanStepCost: { zh: '步骤成本 (USD)', en: 'Step cost (USD)' },
  taskPlanDependencies: { zh: '依赖 ID', en: 'Dependency IDs' },
  taskPlanArtifacts: { zh: '预期产物', en: 'Expected artifacts' },
  taskPlanRevisionArtifacts: { zh: '本次修订原稿', en: 'Original files for this revision' },
  taskPlanDataEgress: { zh: '数据外发', en: 'Data egress' },
  taskPlanUnboundRecipient: {
    zh: '模型接收方尚未确定，本地规划未外发数据。',
    en: 'No model provider has been selected. Local planning sent no data. '
  },
  taskPlanUnboundMaterials: {
    zh: '执行时需提供目标、必要资料与上游步骤结果。',
    en: 'Execution requires the goal, relevant materials and results from earlier steps.'
  },
  taskPlanUnboundProject: {
    zh: '执行时需提供目标、必要项目上下文与上游步骤结果。',
    en: 'Execution requires the goal, relevant project context and results from earlier steps.'
  },
  taskPlanUnboundRevision: {
    zh: '执行时需提供当前目标要求、必要原成果与修改记录。',
    en: 'Execution requires current goal requirements, relevant original deliverables and revision history.'
  },
  taskPlanAcceptance: { zh: '验收条件', en: 'Acceptance criteria' },
  taskPlanRisk: { zh: '风险', en: 'Risk' },
  taskPlanRiskLow: { zh: '低', en: 'Low' },
  taskPlanRiskMedium: { zh: '中', en: 'Medium' },
  taskPlanRiskHigh: { zh: '高', en: 'High' },
  taskPlanRiskCritical: { zh: '严重', en: 'Critical' },
  taskPlanCost: { zh: '成本估算 (USD)', en: 'Cost estimate (USD)' },
  taskPlanCostUnknown: { zh: '未知', en: 'Unknown' },
  taskPlanEgressUndeclared: { zh: '未声明；执行时按资料授权检查', en: 'Not declared; checked against data permissions when executing' },
  taskPlanAdjust: { zh: '调整计划', en: 'Adjust plan' },
  taskPlanChangeReason: { zh: '版本变更原因', en: 'Version change reason' },
  taskPlanHistory: { zh: '版本历史', en: 'Version history' },
  taskPlanSaveVersion: { zh: '保存新版本', en: 'Save new version' },
  taskPlanApprove: { zh: '仅批准', en: 'Approve only' },
  taskPlanApproveHint: { zh: '批准当前版本，稍后手动执行', en: 'Approve this version without starting it' },
  taskPlanExecuteHint: { zh: '立即提交执行，工具授权仍需单独核对', en: 'Submit now. Tool permissions are checked separately.' },
  taskPlanRevoke: { zh: '撤销批准', en: 'Revoke approval' },
  taskPlanApproveExecute: { zh: '批准并执行', en: 'Approve and run' }
}
