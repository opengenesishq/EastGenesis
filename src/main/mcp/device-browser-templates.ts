/**
 * Device / browser automation skill-template library (a la ZCode's
 * android-emulator-plugin + browser-use-plugin MCP skills).
 *
 * EastGenesis already owns `browser-management` (browser_navigate / browser_click
 * / browser_type / browser_screenshot / browser_wait_for / browser_evaluate) and
 * the `McpToolDefinition` registration contract (`src/main/mcp/mcp-client.ts`).
 * This module turns reusable automation workflows into first-class, registerable
 * skill templates — no Electron, no browser process, no filesystem: every helper
 * is a pure function over plain data so it is independently unit-testable.
 *
 * Contrast with ZCode: ZCode ships fixed plugins (`android-dev`, `control-browser`,
 * `web-gui-tester`) as bundled MCP servers. EastGenesis exposes *composable*
 * templates that the LLM or an orchestrator can invoke by id, each resolving to a
 * concrete sequence of the platform's own browser tools.
 */
import type { McpToolDefinition } from './mcp-client'

export type AutomationCategory = 'browser-gui-test' | 'form-automation' | 'screenshot-compare'

/** A single step in an automation workflow: one call to a platform browser tool. */
export interface AutomationStep {
  /** Real platform tool id, e.g. `browser_navigate`, `browser_click`, `browser_type`. */
  tool: string
  /** Human-readable intent of this step (rendered in the plan / approval UI). */
  description: string
  /** Tool parameters; values may carry `{placeholder}` tokens the caller fills. */
  parameters: Record<string, unknown>
}

export interface AutomationParameter {
  name: string
  description: string
  required?: boolean
}

/** One reusable automation skill, resolvable to a sequence of browser-tool calls. */
export interface AutomationSkillTemplate {
  id: string
  title: string
  category: AutomationCategory
  description: string
  steps: AutomationStep[]
  /** Optional template-level parameters (fill-in placeholders for the steps). */
  parameters?: AutomationParameter[]
  /** Number of browser-tool calls; convenience for the caller. */
  estimatedSteps: number
}

export interface AutomationTemplateRegistry {
  templates: AutomationSkillTemplate[]
  byCategory: Record<AutomationCategory, AutomationSkillTemplate[]>
  byId: Map<string, AutomationSkillTemplate>
}

const AUTOMATION_CATEGORIES: AutomationCategory[] = [
  'browser-gui-test',
  'form-automation',
  'screenshot-compare'
]

/** Build a registry from a template list. Throws on duplicate ids or empty input. */
export function registerAutomationTemplates(templates: AutomationSkillTemplate[]): AutomationTemplateRegistry {
  if (!Array.isArray(templates) || templates.length === 0) {
    throw new Error('registerAutomationTemplates: at least one template is required')
  }
  const byId = new Map<string, AutomationSkillTemplate>()
  const byCategory = AUTOMATION_CATEGORIES.reduce((acc, category) => {
    acc[category] = []
    return acc
  }, {} as Record<AutomationCategory, AutomationSkillTemplate[]>)

  for (const template of templates) {
    if (!template.id || byId.has(template.id)) {
      throw new Error(`registerAutomationTemplates: duplicate or empty template id "${template.id}"`)
    }
    if (!Array.isArray(template.steps) || template.steps.length === 0) {
      throw new Error(`registerAutomationTemplates: template "${template.id}" has no steps`)
    }
    byId.set(template.id, template)
    byCategory[template.category].push(template)
  }

  return { templates: [...templates], byCategory, byId }
}

/** JSON Schema for a template's parameters, shaped for the MCP tool input contract. */
function parametersToInputSchema(parameters?: AutomationParameter[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  const required: string[] = []
  for (const parameter of parameters ?? []) {
    properties[parameter.name] = {
      type: 'string',
      description: parameter.description
    }
    if (parameter.required) required.push(parameter.name)
  }
  return { type: 'object', properties, required }
}

/**
 * Convert templates to MCP tool definitions so each skill can be registered on an
 * MCP server (name = template id, description = template description).
 */
export function templatesToMcpTools(templates: AutomationSkillTemplate[]): McpToolDefinition[] {
  return templates.map((template) => ({
    name: template.id,
    description: template.description,
    inputSchema: parametersToInputSchema(template.parameters),
    annotations: {
      title: template.title,
      readOnlyHint: template.category === 'screenshot-compare',
      openWorldHint: true
    }
  }))
}

/** Default reusable automation templates — the EastGenesis answer to ZCode's bundled skills. */
export const DEFAULT_AUTOMATION_TEMPLATES: AutomationSkillTemplate[] = [
  {
    id: 'browser-gui-test',
    title: 'Browser GUI smoke test',
    category: 'browser-gui-test',
    description:
      'Navigate to a target page, wait for the app to mount, assert the visible title, drive the primary CTA, then capture a screenshot for the record.',
    parameters: [{ name: 'url', description: 'Target URL to test', required: true }],
    estimatedSteps: 5,
    steps: [
      { tool: 'browser_navigate', description: 'Navigate to the target URL', parameters: { url: '{url}' } },
      { tool: 'browser_wait_for', description: 'Wait for the root app to mount', parameters: { selector: '#app', timeoutMs: 8000 } },
      { tool: 'browser_evaluate', description: 'Read the document title for assertion', parameters: { script: 'document.title' } },
      { tool: 'browser_click', description: 'Drive the primary call-to-action', parameters: { selector: 'button[data-action="primary"]' } },
      { tool: 'browser_screenshot', description: 'Capture the resulting state', parameters: { selector: '#app' } }
    ]
  },
  {
    id: 'form-automation',
    title: 'Form fill + submit',
    category: 'form-automation',
    description:
      'Open a form, fill each named field, submit, wait for the success indicator, and screenshot the confirmation.',
    parameters: [
      { name: 'url', description: 'Form page URL', required: true },
      { name: 'fields', description: 'Map of field selector -> value', required: true },
      { name: 'submitSelector', description: 'Selector of the submit button', required: true },
      { name: 'successSelector', description: 'Selector of the success indicator', required: true }
    ],
    estimatedSteps: 5,
    steps: [
      { tool: 'browser_navigate', description: 'Open the form', parameters: { url: '{url}' } },
      { tool: 'browser_wait_for', description: 'Wait for the form to render', parameters: { selector: 'form', timeoutMs: 8000 } },
      { tool: 'browser_type', description: 'Fill a field', parameters: { selector: '{fields.email}', text: '{email}' } },
      { tool: 'browser_click', description: 'Submit the form', parameters: { selector: '{submitSelector}' } },
      { tool: 'browser_wait_for', description: 'Wait for the success indicator', parameters: { selector: '{successSelector}', timeoutMs: 8000 } }
    ]
  },
  {
    id: 'screenshot-compare',
    title: 'Baseline screenshot capture',
    category: 'screenshot-compare',
    description:
      'Capture a deterministic screenshot of a page for visual regression: mount the page, wait for stability, and record the screenshot with its DOM metadata.',
    parameters: [
      { name: 'url', description: 'Page URL', required: true },
      { name: 'baselinePath', description: 'Where to store the baseline screenshot (optional)', required: false }
    ],
    estimatedSteps: 3,
    steps: [
      { tool: 'browser_navigate', description: 'Load the page', parameters: { url: '{url}' } },
      { tool: 'browser_wait_for', description: 'Wait for the page body to be stable', parameters: { selector: 'body', timeoutMs: 6000 } },
      { tool: 'browser_screenshot', description: 'Capture the baseline screenshot', parameters: { selector: 'body' } }
    ]
  }
]

/** Factory for the default template set (fresh array per call). */
export function defaultAutomationTemplates(): AutomationSkillTemplate[] {
  return DEFAULT_AUTOMATION_TEMPLATES.map((template) => ({
    ...template,
    steps: template.steps.map((step) => ({ ...step, parameters: { ...step.parameters } }))
  }))
}
