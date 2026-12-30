import type { DocumentAttachmentView, ImageAttachmentView } from './types'
import type { OfficeRevisionIntent } from './office-revision-types'
import type { SessionGoalRevisionIntent } from './session-goal-revision'
import type { SessionRequirementRevisionIntent } from './session-requirement-revision'

export interface SendMessagePayload {
  /** Composer preview identity. Checked before dispatch, never part of the model request. */
  outboundPreviewDigest?: string
  officeRevisionIntent?: OfficeRevisionIntent
  requirementRevisionIntent?: SessionRequirementRevisionIntent
  goalRevisionIntent?: SessionGoalRevisionIntent
  text: string
  images?: ImageAttachmentView[]
  documents?: DocumentAttachmentView[]
  /** Internal callers may supply a stable id for crash-safe outbox delivery. */
  messageId?: string
}
