import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { HTMLAttributes, MouseEvent, ReactNode } from 'react'
import { isTopFocusLayer, useFocusTrap } from '../../hooks/use-focus-trap'
import { EGDialogHeader } from './DialogHeader'
import { EGButton, type EGButtonProps } from './Button'
import { approvalKey, createEGApprovalRequests, type EGApprovalRequests, type EGApprovalStatus } from './approval-requests'

export type { EGApprovalStatus } from './approval-requests'

/* ================================ 审批卡片（DS-02）======================= */
export type EGApprovalDecisionId = 'allow-now' | 'allow-limited' | 'reject' | 'view-diff' | 'verify'

export interface EGApprovalDecision {
  id: EGApprovalDecisionId
  label: ReactNode
  onClick?: () => void
  /** 查看和核对可自定样式。授权与拒绝始终使用同等醒目的中性按钮。 */
  variant?: EGButtonProps['variant']
  disabled?: boolean
  /** 兼容旧调用者。查看差异和核对始终只读，提交决定不能通过此标志绕过互斥。 */
  submit?: boolean
}

export interface EGApprovalRisk {
  /** DS-02：有来源才展示风险；无来源不写“中等风险”。 */
  source: string
  level?: 'low' | 'medium' | 'high' | 'unknown'
  text?: string
}

export interface EGApprovalObject {
  label: string
  value: ReactNode
}

export interface EGApprovalProps extends HTMLAttributes<HTMLDivElement> {
  toolName: string
  objects: EGApprovalObject[]
  /** 风险来源/等级/说明；缺 source 则不显示风险。 */
  risk?: EGApprovalRisk
  /** 授权有效范围。 */
  scope?: ReactNode
  /** 限时授权的截止时间。 */
  deadline?: ReactNode
  /** 当前状态。结算后只保留可用的查看、核对入口。 */
  status?: EGApprovalStatus
  /** 可交互决定；无决定时不显示操作区。 */
  decisions?: EGApprovalDecision[]
  /** DS-02：未确认时只读。 */
  readOnly?: boolean
  /** DS-02：传此回调即自动生成“查看差异”入口（仅本次展示，不做决定）。 */
  onDiff?: () => void
  /** 由父组件持有，跨卡片、切换和重挂载共享。受管请求必须提供会话和请求标识。 */
  requests?: EGApprovalRequests
  sessionId?: string
  requestId?: string | number
}

function isDecision({ id }: EGApprovalDecision): boolean {
  return id === 'allow-now' || id === 'allow-limited' || id === 'reject'
}

const STATUS_LABEL: Record<EGApprovalStatus, string> = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已拒绝',
  expired: '已过期',
  failed: '执行失败'
}

const STATUS_VARIANT: Record<EGApprovalStatus, 'brand' | 'ok' | 'err' | 'warn' | 'info'> = {
  pending: 'brand',
  approved: 'ok',
  rejected: 'err',
  expired: 'warn',
  failed: 'info'
}

const LEVEL_CN: Record<NonNullable<EGApprovalRisk['level']> | 'unknown', string> = {
  high: '高风险',
  medium: '中等风险',
  low: '低风险',
  unknown: '等级未知'
}

/**
 * EGApproval — Agent 审批卡片。
 * DS-02：工具、对象、影响、风险来源、可用决定、有效范围、截止时间、当前状态
 * 全部由调用方传入；风险等级由 risk.level 决定（无来源不推测“中等”）；
 * 差异/删除/审批由调用方分场景控制；无决定或结算态不显示可操作决定；
 * 限时授权单独列有效期与范围；同一请求的允许和拒绝互斥。
 */
export const EGApproval = ({
  toolName,
  objects,
  risk,
  scope,
  deadline,
  status: reportedStatus = 'pending',
  decisions = [],
  readOnly,
  onDiff,
  requests,
  sessionId,
  requestId,
  className,
  children,
  ...rest
}: EGApprovalProps) => {
  // 旧版独立示例仅有本地回调，按回调实例隔离。绝不从标题、路径或 DOM id 猜测请求身份。
  const localOnly = requests === undefined && sessionId === undefined
  const anonymous = localOnly && requestId === undefined
  const callback = anonymous ? decisions.find(isDecision)?.onClick : undefined
  const localRequests = useMemo(createEGApprovalRequests, [callback])
  const owner = requests ?? localRequests
  const session = localOnly ? 'local' : sessionId
  const request = anonymous ? 'callback' : requestId
  const key = approvalKey(session, request)
  const snapshot = () => key && owner.get(key)
  const state = useSyncExternalStore(owner.subscribe, snapshot, snapshot)
  const statusNode = useRef<HTMLSpanElement>(null)
  const previous = useRef({ owner, key, reportedStatus })
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { owner, key, reportedStatus }
    if (!key || !session || request === undefined) return
    if (reportedStatus !== 'pending') owner.settle(session, request, reportedStatus)
    else if (last.owner === owner && last.key === key && last.reportedStatus === 'failed') {
      owner.confirmPending(session, request)
    }
  }, [owner, key, session, request, reportedStatus])
  const status = state && state !== 'submitting' ? state : reportedStatus
  const inFlight = state === 'submitting' && status === 'pending'
  // DS-02：风险来源去空白后再判定。无有效来源不写等级、不显示无依据说明；
  // 已知来源 + 未知等级写“等级未知”。
  const riskSource = (risk?.source ?? '').trim()
  const riskLevel = risk?.level
  const levelWarn = riskLevel === 'medium' || riskLevel === 'high' ? 'warn' : 'default'

  // DS-02：调用方传 onDiff 即自动生成“查看差异”入口，并按 id 去重
  const base: EGApprovalDecision[] = onDiff
    ? [{ id: 'view-diff', label: '查看差异', variant: 'ghost', onClick: onDiff, submit: false }]
    : []
  const seen = new Set<string>()
  const actions = [...base, ...decisions].flatMap((d) => {
    const submit = isDecision(d)
    if (seen.has(d.id) || (!submit && d.id !== 'verify' && d.id !== 'view-diff')) return []
    if (submit && (readOnly || !key || status !== 'pending')) return []
    seen.add(d.id)
    const enabled = !d.disabled && typeof d.onClick === 'function' && !(submit && inFlight)
    const dispatch = ({ currentTarget }: MouseEvent<HTMLButtonElement>): void => {
      if (!enabled || !d.onClick || (submit && (!key || !owner.begin(key)))) return
      // 按钮即将禁用或移除。仅在它正持有焦点时同步移交，异步回写不触发回焦。
      const doc = currentTarget.ownerDocument
      if (submit && doc.activeElement === currentTarget && doc.hasFocus()) {
        statusNode.current?.focus()
      }
      d.onClick()
    }
    return [{ decision: d, submit, enabled, dispatch }]
  })

  return (
    <div className={['eg-card', 'eg-approval', className].filter(Boolean).join(' ')} {...rest}>
      <div className="eg-card__head" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span key={key} ref={statusNode} tabIndex={-1} role="status" style={{ scrollMarginBlock: 4 }}
          className={['eg-tag', `eg-tag--${STATUS_VARIANT[status]}`].filter(Boolean).join(' ')}>
          {inFlight ? '等待确认' : STATUS_LABEL[status]}
        </span>
        <span style={{ fontWeight: 600 }}>{toolName}</span>
        {/* DS-02：仅在有风险来源时展示等级；无来源不推测“中等” */}
        {riskSource ? (
          <span
            className={['eg-tag', levelWarn].filter(Boolean).join(' ')}
            style={{ marginLeft: 'auto' }}
          >
            {LEVEL_CN[riskLevel ?? 'unknown']}
          </span>
        ) : null}
      </div>
      <div className="eg-card__body">
        <div className="eg-approval__obj">
          {objects.map((o, i) => (
            <span className="eg-approval__obj-line" key={i}>
              <b>{o.label}：</b>
              <code>{o.value}</code>
            </span>
          ))}
        </div>
        {/* DS-02：仅在有风险来源时展示影响说明；无有效来源（含纯空格）不显示 */}
        {riskSource.length > 0 && (
          <div className="eg-approval__impact">
            风险来源：{riskSource}{risk?.text != null && ` — ${risk.text}`}
          </div>
        )}
        {/* DS-02：有限授权单独列有效期与范围 */}
        {(scope != null || deadline != null) && (
          <div className="eg-approval__impact">
            {scope != null && <>有效范围：{scope}<br /></>}
            {deadline != null && <>限时授权截止：{deadline}</>}
          </div>
        )}
        {children}
        {(actions.some(({ enabled }) => enabled) || (inFlight && actions.length > 0)) && (
          <div className="eg-approval__actions">
            {actions.map(({ decision, submit, enabled, dispatch }) => (
              <EGButton
                key={decision.id}
                className={submit ? 'eg-approval__decision' : undefined}
                size={submit ? 'md' : 'sm'}
                variant={submit ? (decision.id === 'reject' ? 'secondary' : 'approve') : (decision.variant ?? 'ghost')}
                disabled={!enabled}
                onClick={dispatch}
              >
                {decision.label}
              </EGButton>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/* ================================ 对话框（DS-03）========================== */
export interface EGModalProps {
  open: boolean
  title: ReactNode
  /** 缺省时沿用最近的 lang，包括宿主页面设置的语言。 */
  lang?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  /** DS-03：遮罩关闭策略可选。 */
  onCloseOnOverlayClick?: boolean
}

/**
 * EGModal — 圆角 16px 对话框（DS-03）：
 * 用可响应节点变化的 ref 交给 useFocusTrap（节点挂载后才激活陷阱）；
 * 仅栈顶弹窗接收 Tab/Esc，底层引导/菜单暂停；关闭返回焦点；
 * 正文可收缩可滚动、页脚可达；每个弹窗唯一标题 id 并关联；
 * 关闭按钮类型明确、有可访问名称。
 */
export const EGModal = ({
  open,
  title,
  lang,
  onClose,
  children,
  footer,
  onCloseOnOverlayClick = true
}: EGModalProps) => {
  const containerId = useId()
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null)
  useFocusTrap(dialog, open, onClose)

  if (!open) return null

  const locale = lang ?? dialog?.closest('[lang]')?.getAttribute('lang') ??
    (typeof document === 'undefined' ? 'zh' : document.documentElement.lang)
  return (
    <div
      className="eg-overlay eg-overlay--open"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        if (onCloseOnOverlayClick && isTopFocusLayer(dialog)) onClose()
      }}
    >
      <div
        ref={setDialog}
        className="eg-dialog eg-dialog-frame"
        lang={lang}
        role="dialog"
        aria-modal="true"
        aria-labelledby={containerId}
      >
        <EGDialogHeader
          titleId={containerId}
          title={title}
          closeLabel={/^en(?:-|$)/i.test(locale) ? 'Close dialog' : '关闭对话框'}
          onClose={onClose}
        />
        <div className="eg-dialog__body" tabIndex={-1}>{children}</div>
        {footer != null && <div className="eg-dialog__foot">{footer}</div>}
      </div>
    </div>
  )
}

/* ================================ 上下文用量（DS-06）==================== */
export interface EGContextBarProps extends HTMLAttributes<HTMLDivElement> {
  used: number
  max: number
  /** DS-06：显式级别优先；未传时按占比自动判定。 */
  level?: 'ok' | 'warn' | 'crit'
  label?: ReactNode
  statusLabel?: ReactNode
}

/** EGContextBar — 上下文用量进度；显式/推断级别一致；上限未知时如实显示。 */
export const EGContextBar = ({ used, max, level, label, statusLabel, className, ...rest }: EGContextBarProps) => {
  const unknown = !(max > 0)
  const pct = unknown ? 0 : Math.min(100, Math.round((used / max) * 100))
  const auto: 'ok' | 'warn' | 'crit' = level ?? (pct >= 90 ? 'crit' : pct >= 70 ? 'warn' : 'ok')
  const variant = auto === 'ok' ? 'ok' : auto === 'warn' ? 'warn' : 'err'
  return (
    <div className={['eg-ctx', `eg-ctx--${auto}`, className].filter(Boolean).join(' ')} {...rest}>
      <span style={{ width: 72, flexShrink: 0 }}>
        {label ?? (unknown ? '未知' : `${(used / 1000).toFixed(0)}K / ${(max / 1000).toFixed(0)}K`)}
      </span>
      <div className="eg-ctx__bar">
        <span style={{ width: `${pct}%` }} />
      </div>
      <span className={['eg-tag', `eg-tag--${variant}`].filter(Boolean).join(' ')}>
        {statusLabel ?? (unknown ? '上限未知' : auto === 'ok' ? '正常' : auto === 'warn' ? '接近上限' : '即将溢出')}
      </span>
    </div>
  )
}
