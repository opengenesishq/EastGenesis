import type { ProjectResourcePromptUsage } from '../../shared/project-workspace-types'

const MAX_PROMPT_CHARS = 48_000
const MAX_SOURCE_CHARS = 12_000

/** Both existing budgets count UTF-16 code units. Leave one unused if a
 * Unicode scalar would span the boundary. Byte counts use the actual UTF-8. */
export function boundedResourceText(text: string, limit = MAX_SOURCE_CHARS): string {
  const end = Math.min(text.length, Math.max(0, limit))
  const last = text.charCodeAt(end - 1)
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? end - 1 : end)
}

interface SourceBody {
  content: string
  bytes: number
  truncated: boolean
}

/** Preserve source priority. A later small resource must not jump over an
 * earlier one whose header or first character could not fit. */
export class ProjectResourcePrompt {
  private exhausted = false
  private sections = 0

  constructor(private text: string) {}

  get prompt(): string { return this.sections ? this.text : '' }

  append(header: string[], body?: SourceBody): ProjectResourcePromptUsage {
    if (this.exhausted) return this.omit()
    const prefix = '\n\n' + header.join('\n')
    const available = MAX_PROMPT_CHARS - this.text.length - prefix.length
    if (available < 0) return this.omit()
    if (!body) {
      this.text += prefix
      this.sections++
      return { promptCoverage: 'metadata', promptContentBytes: 0 }
    }

    const size = '\nbytes: ' + body.bytes
    const clipped = body.content.length + size.length + 2 > available
    const partial = body.truncated || clipped
    const label = size + (partial ? ' (content truncated)' : '') + '\n\n'
    if (available < label.length) return this.omit()
    const visible = boundedResourceText(body.content, available - label.length)
    if (!visible && body.content) return this.omit()
    this.text += prefix + label + visible
    this.sections++
    // A per-source limit does not consume the remaining shared budget.
    if (visible.length < body.content.length) this.exhausted = true
    return { promptCoverage: partial ? 'partial' : 'full', promptContentBytes: Buffer.byteLength(visible, 'utf8') }
  }

  private omit(): ProjectResourcePromptUsage {
    this.exhausted = true
    return { promptCoverage: 'omitted', promptContentBytes: 0 }
  }
}
