// Standalone test for the device / browser automation skill-template library —
// EastGenesis's composable answer to ZCode's bundled android-emulator-plugin /
// browser-use-plugin MCP skills. Pure functions over plain data, zero Electron.
// Run with: node --import ./scripts/run-spec.mjs scripts/mcp-device-browser-templates.spec.ts
import {
  registerAutomationTemplates,
  templatesToMcpTools,
  defaultAutomationTemplates,
  DEFAULT_AUTOMATION_TEMPLATES,
  type AutomationSkillTemplate
} from '../src/main/mcp/device-browser-templates'

let passed = 0
let failed = 0

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`)
  }
}
function checkTrue(label: string, actual: unknown): void {
  check(label, actual, true)
}

function throws(fn: () => void): boolean {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

console.log('== DoD1: ≥3 reusable templates, each with description + steps ==')
check('default template count is 3', DEFAULT_AUTOMATION_TEMPLATES.length, 3)
for (const template of DEFAULT_AUTOMATION_TEMPLATES) {
  check(`${template.id} has non-empty description`, typeof template.description === 'string' && template.description.length > 0, true)
  check(`${template.id} has steps`, Array.isArray(template.steps) && template.steps.length > 0, true)
  check(`${template.id} estimatedSteps matches`, template.estimatedSteps, template.steps.length)
}

console.log('== DoD1: template categories cover browser-GUI test / form / screenshot ==')
check('browser-gui-test id present', DEFAULT_AUTOMATION_TEMPLATES.find((t) => t.category === 'browser-gui-test')?.id, 'browser-gui-test')
check('form-automation id present', DEFAULT_AUTOMATION_TEMPLATES.find((t) => t.category === 'form-automation')?.id, 'form-automation')
check('screenshot-compare id present', DEFAULT_AUTOMATION_TEMPLATES.find((t) => t.category === 'screenshot-compare')?.id, 'screenshot-compare')
check('steps use real browser-tool ids', [...new Set(DEFAULT_AUTOMATION_TEMPLATES.flatMap((t) => t.steps).map((s) => s.tool))].sort(), [
  'browser_click', 'browser_evaluate', 'browser_navigate', 'browser_screenshot', 'browser_type', 'browser_wait_for'
])

console.log('== DoD2: templates are registerable on the MCP registry ==')
const registry = registerAutomationTemplates(defaultAutomationTemplates())
check('registry holds 3 templates', registry.templates.length, 3)
check('registry byId maps all three ids', [...registry.byId.keys()].sort(), ['browser-gui-test', 'form-automation', 'screenshot-compare'])
check('registry byCategory counts', Object.values(registry.byCategory).map((arr) => arr.length), [1, 1, 1])

console.log('== DoD2: templates convert to MCP tool definitions ==')
const tools = templatesToMcpTools(defaultAutomationTemplates())
check('one MCP tool per template', tools.length, 3)
check('tool name = template id', tools.map((t) => t.name).sort(), ['browser-gui-test', 'form-automation', 'screenshot-compare'])
check('tool description present', tools.every((t) => typeof t.description === 'string' && t.description.length > 0), true)
check('tool inputSchema declares url required', tools.find((t) => t.name === 'browser-gui-test')?.inputSchema, {
  type: 'object',
  properties: { url: { type: 'string', description: 'Target URL to test' } },
  required: ['url']
})
check('screenshot-compare tool is read-only', tools.find((t) => t.name === 'screenshot-compare')?.annotations?.readOnlyHint, true)
check('form-automation tool lists required params', (tools.find((t) => t.name === 'form-automation')?.inputSchema as { required: string[] }).required, [
  'url', 'fields', 'submitSelector', 'successSelector'
])

console.log('== boundaries: duplicate / empty / no-step templates are rejected ==')
check('duplicate id throws', throws(() => registerAutomationTemplates([
  DEFAULT_AUTOMATION_TEMPLATES[0],
  { ...DEFAULT_AUTOMATION_TEMPLATES[0], id: 'browser-gui-test', title: 'dup', steps: DEFAULT_AUTOMATION_TEMPLATES[0].steps }
])), true)
check('empty list throws', throws(() => registerAutomationTemplates([])), true)
check('template with no steps throws', throws(() => registerAutomationTemplates([
  { id: 'empty', title: 'empty', category: 'browser-gui-test', description: 'no steps', steps: [], estimatedSteps: 0 }
])), true)

console.log('== boundaries: default templates are deep-copied per call ==')
const a = defaultAutomationTemplates()
const b = defaultAutomationTemplates()
check('distinct registry instances', a !== b, true)
check('step parameters are not shared by reference', a[0].steps[0].parameters !== b[0].steps[0].parameters, true)
a[0].steps[0].parameters.url = 'MUTATED'
check('mutating one copy does not affect the other', b[0].steps[0].parameters.url, '{url}')

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)
