/* EastGenesis 设计系统 · 公共组件库（P0-2）barrel 导出
 * DS-01：仅导出组件，不含 ComponentShowcase / showcase-mount，
 * 避免「总入口 ↔ 样板」互相导入，且导入组件不会注册全局样板开关。 */
/* 同源样式入口：按公共入口引入 EG 组件即可拿到令牌与组件样式，无需另行导入 css。 */
import './design-tokens.css'
import './components.css'

export { EGActionIcon, type EGActionIconName } from './components/ActionIcon'
export { EGButton, type EGButtonProps, type EGButtonVariant, type EGButtonSize } from './components/Button'
export {
  EGInput,
  type EGInputProps,
  EGTextarea,
  type EGTextareaProps,
  EGSelect,
  type EGSelectProps,
  EGCheck,
  type EGCheckProps,
  EGRadio,
  EGSwitch,
  type EGSwitchProps
} from './components/Fields'
export {
  EGField,
  type EGFieldProps,
  EGCard,
  type EGCardProps,
  EGBadge,
  type EGBadgeProps,
  EGTag,
  type EGTagProps,
  EGNotice,
  type EGNoticeProps
} from './components/Molecules'
export {
  EGApproval,
  type EGApprovalDecision,
  type EGApprovalRisk,
  type EGApprovalStatus,
  type EGApprovalProps,
  type EGApprovalObject,
  EGContextBar,
  type EGContextBarProps,
  EGModal,
  type EGModalProps
} from './components/Agent'
export { createEGApprovalRequests, type EGApprovalRequests } from './components/approval-requests'
