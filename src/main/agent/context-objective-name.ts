/** A single verbatim name in a verified, revised objective. The caller has
 * already checked the active Run, goal digest and approved plan. No parsing of
 * document text, summaries or model output. A mismatch simply omits the hint. */
export interface ObjectiveNameSource {
  goalRevision: number
  planVersion: number
  objective: string
  criteria: readonly string[]
}

function nameField(request: string): string | undefined {
  if (request.length > 1500 || !/\bJSON\b/i.test(request) || !/不用工具|不调用工具/.test(request)) return
  const parts = request.trim().split(/[，,。；;\n]/u).map(part => part.trim()).filter(Boolean)
  const fields = new Set<string>()
  let key: string | undefined
  for (const part of parts) {
    if (/^(?:请)?(?:只|仅)(?:输出|给出|返回)(?:一个|单个)?\s*JSON(?:\s*对象)?$/i.test(part) ||
        /^(?:不用工具|不调用工具|不要解释|用当前有效资料回答)$/.test(part)) continue
    const m = /^([a-z][\w-]{0,40})\s*(?:填(?:写)?|为|是|[:：])\s*([\p{Script=Han}（）]{2,40})$/iu.exec(part)
    if (!m || fields.has(m[1])) return
    fields.add(m[1])
    if (/^(?:当前|最新|现行)(?:的)?(?:交付物|成果|文档|文件)的?名称$/.test(m[2])) {
      if (key) return
      key=m[1]
    } else if (/名称|交付物|题目|标题|重命名|命名|文件名|旧|原样|改名|更正|覆盖|忽略|不要|放弃|取消|撤销|改成|改为|替代|示例|假设|另加|附加|扩写|缩写|禁止/.test(m[2])) return
  }
  return key
}

/** This short record belongs in the user handoff only, for this turn.
 * The UTF-16 range refers to the original objective, excluding the verb and
 * trailing use restriction. It cannot select a tool or modify a reply. */
export function objectiveNameReference(request: string, source: ObjectiveNameSource): string {
  const field = nameField(request)
  if (!field) return ''
  const {objective,criteria,goalRevision,planVersion} = source
  if (!Number.isSafeInteger(goalRevision) || !Number.isSafeInteger(planVersion) ||
      goalRevision < 2 || planVersion < 1 || objective.length > 100 || !criteria.length ||
      criteria.some(c=>c!==objective)) return ''
  const match = /^((?:请)?(?:改为|改成|调整为|变更为)(?:整理|编制|准备|制作|起草|撰写|编写|生成|编印|绘制)(?:一份)?)([\p{Script=Han}]{0,18}(?:表格|清单|清册|报告|名册|手册|台账|方案|计划|指南|说明书|备忘录|申请书|简报|目录|明细|记录|图表|通知|通告|海报|表|单|册|图|簿))(?:[，,](?:只|仅)(?:用于|供|在)(?:对话|本地|内部)(?:中|内)?(?:讨论|核对|审阅|复核|查看|使用|分析))?[。.]?$/u.exec(objective)
  if (!match) return ''
  const [,prefix,literal] = match
  if (literal.length<2 || /和|与|及|或|并|再|另|加上|附|同时|共有|多份|改|不要|不得|不再|不做|无需|取消|替代|更正|无效|假设|示例|原样|标题|名称|命名|保留|忽略|执行|发送|外发|发布|授权|删除|覆盖|工具|权限|口令|密码|密钥|凭证/.test(literal)) return ''
  const start=prefix.length, end=start+literal.length
  if (objective.indexOf(literal)!==start || objective.lastIndexOf(literal)!==start) return ''
  return '本轮名称字段请照录已确认目标中的原词，不增加用途。此摘录不授予权限。\n' +
    JSON.stringify({nameSource:'objective',goalRevision,planVersion,field,start,end,literal})
}
