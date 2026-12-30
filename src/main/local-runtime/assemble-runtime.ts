/**
 * Local-runtime assembler — turns a project's file contents into a
 * "one-click ready" runtime configuration.
 *
 * This is a PURE, dependency-light increment that sits *beside* the existing
 * desktop runtime model (`local-runtime-status.inspectLocalRuntimes`,
 * `sandbox/local-execution`). It never calls them and never touches
 * `native-runtime-contract` provider machinery. Instead it:
 *
 *   - reads project files (requirements.txt / package.json) as plain text,
 *   - detects which runtimes the project needs (python / node / office toolchain),
 *   - binds each to the matching local interpreter supplied by the caller
 *     (the same shape `inspectLocalRuntimes` produces — injected for testability),
 *   - emits a manifest-style assembly ready to be wired into the executor.
 *
 * The contrast to DeepSeek Harness (which ships a pre-bundled, hard-coded
 * `runtime.json` + `dependencies/{python,node,pnpm}` baked into the installer)
 * is intentional: DeepSeek is static and machine-bound; this module is
 * adaptive — it inspects the actual project, binds whatever interpreter is
 * already present, and flags only what is genuinely missing.
 */
import type { LocalRuntimeInfo } from '../../shared/local-runtime-types'

export interface LocalRuntimeProjectFiles {
  /** Contents of `requirements.txt`; plain text, no filesystem access. */
  requirementsTxt?: string | null
  /** Contents of `package.json`; plain JSON text, no filesystem access. */
  packageJson?: string | null
}

export interface AssembleRuntimeEnvOptions {
  chinaMirrorEnabled?: boolean
  npmRegistry?: string
  pipIndexUrl?: string
}

export interface AssembleRuntimeOptions {
  /** Local interpreters already detected (same shape as `inspectLocalRuntimes` output). */
  detectedRuntimes?: readonly LocalRuntimeInfo[]
  env?: AssembleRuntimeEnvOptions
  /** Injectable clock so `generatedAt` is snapshot-assertable. */
  nowMs?: number
  platform?: string
}

export type RuntimeBindingKind = 'detected' | 'pending'

export interface LocalRuntimeBinding {
  id: LocalRuntimeInfo['id']
  name: string
  available: boolean
  executable?: string
  version?: string
  binding: RuntimeBindingKind
  engineSatisfied?: boolean
}

export interface PythonDependency {
  name: string
  /** PEP 508 specifier portion (e.g. `==1.26.0`, `>=2.0`, `` when pinned loosely). */
  spec: string
}

export interface NodeDependency {
  name: string
  version: string
  dev: boolean
}

export interface OfficeToolchainBinding {
  /** Triggering dependency names (intersection of detected deps and office ops). */
  requires: string[]
  /** Skill ids to enable, mirroring DeepSeek's `office-skills/office-*` set. */
  skills: string[]
}

export interface RuntimeCapability {
  canRun: boolean
  missing: string[]
  warns: string[]
}

export interface LocalRuntimeCommands {
  prepare: string[]
  test?: string
  start?: string
}

export interface LocalRuntimeAssembly {
  schemaVersion: number
  generatedAt: number
  platform: string
  runtimes: LocalRuntimeBinding[]
  dependencies: { python: PythonDependency[]; node: NodeDependency[] }
  officeToolchain: OfficeToolchainBinding | null
  commands: LocalRuntimeCommands
  env: Record<string, string>
  capability: RuntimeCapability
}

/** @internal only — pure helpers, never exported as public API. */
export const ASSEMBLER_SCHEMA_VERSION = 1

const PYTHON_OFFICE_OPS = ['docx', 'openpyxl', 'pptx', 'reportlab', 'weasyprint', 'pdfkit', 'fpdf', 'markdown']
const NODE_OFFICE_OPS = ['docx', 'exceljs', 'pptxgenjs', 'pdfkit', 'sharp']

function normalizePlatform(platform: string | undefined): string {
  return platform ?? 'linux'
}

function buildAssemblyEnv(env: AssembleRuntimeEnvOptions | undefined): Record<string, string> {
  if (env?.chinaMirrorEnabled !== true) return {}
  const out: Record<string, string> = {}
  const npmRegistry = env.npmRegistry?.trim()
  const pipIndexUrl = env.pipIndexUrl?.trim()
  if (npmRegistry) out.NPM_CONFIG_REGISTRY = npmRegistry
  if (pipIndexUrl) out.PIP_INDEX_URL = pipIndexUrl
  return out
}

/** Parse requirements.txt into a de-duplicated dependency list. */
export function parseRequirements(text: string | null | undefined): PythonDependency[] {
  if (!text) return []
  const out: PythonDependency[] = []
  const seen = new Set<string>()
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#', 1)[0].trim() // strip inline comments
    if (!line || line.startsWith('-')) continue // skip options like -r / -e / --index
    const match = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(.*)$/)
    if (!match) continue
    const name = match[1]
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ name, spec: (match[2] || '').trim() })
  }
  return out
}

interface ParsedPackageJson {
  engines?: Record<string, string>
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  parseOk: boolean
}

function parsePackageJson(text: string | null | undefined): ParsedPackageJson {
  if (!text) return { parseOk: false }
  try {
    const pkg = JSON.parse(text) as Record<string, unknown>
    return {
      engines: safeStringMap(pkg.engines),
      scripts: safeStringMap(pkg.scripts),
      dependencies: safeStringMap(pkg.dependencies),
      devDependencies: safeStringMap(pkg.devDependencies),
      parseOk: true
    }
  } catch {
    return { parseOk: false } // malformed package.json → tolerated, yields empty deps
  }
}

function safeStringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Detect office toolchain needs from either Python or Node dependency names. */
function detectOfficeToolchain(
  pythonDeps: PythonDependency[],
  nodeDeps: NodeDependency[]
): OfficeToolchainBinding | null {
  const requires: string[] = []
  const skills = new Set<string>()

  const addPy = (op: string): void => {
    requires.push(op)
    if (op === 'openpyxl') skills.add('office-xlsx')
    else if (op === 'docx') skills.add('office-docx')
    else if (op === 'pptx') skills.add('office-pptx')
    else if (['reportlab', 'weasyprint', 'pdfkit', 'fpdf'].includes(op)) skills.add('office-export-pdf')
  }
  const addNode = (op: string): void => {
    requires.push(op)
    if (op === 'docx') skills.add('office-docx')
    else if (op === 'exceljs') skills.add('office-xlsx')
    else if (op === 'pptxgenjs') skills.add('office-pptx')
    else if (op === 'pdfkit') skills.add('office-export-pdf')
  }

  for (const dep of pythonDeps) if (PYTHON_OFFICE_OPS.includes(dep.name.toLowerCase())) addPy(dep.name.toLowerCase())
  for (const dep of nodeDeps) if (NODE_OFFICE_OPS.includes(dep.name.toLowerCase())) addNode(dep.name.toLowerCase())

  if (requires.length === 0) return null
  return { requires, skills: [...skills].sort() }
}

function parseVersionTokens(version: string): [number, number] {
  const match = version.match(/(\d+)\.(\d+)/)
  if (!match) return [0, 0]
  return [Number(match[1]), Number(match[2])]
}

function satisfiesEngine(actual: string, range: string): boolean {
  const m = range.match(/>=\s*(\d+)\.(\d+)|>=\s*(\d+)/)
  if (!m) return true // non-gte ranges are treated as informational
  const min = [Number(m[1] ?? m[3]), Number(m[2] ?? 0)]
  const actualTokens = parseVersionTokens(actual)
  return actualTokens[0] > min[0] || (actualTokens[0] === min[0] && actualTokens[1] >= min[1])
}

function bindRuntime(
  id: LocalRuntimeInfo['id'],
  name: string,
  detected: readonly LocalRuntimeInfo[],
  required: boolean
): LocalRuntimeBinding {
  const found = detected.find((rt) => rt.id === id)
  if (found && found.available) {
    return { id, name, available: true, executable: found.executable, version: found.version, binding: 'detected' }
  }
  return { id, name, available: false, binding: required ? 'pending' : 'detected' }
}

/**
 * Assemble a one-click-ready runtime configuration for a project from its file
 * contents. Pure: no filesystem, no child processes, no provider/runtime core.
 */
export function assembleLocalRuntime(
  files: LocalRuntimeProjectFiles,
  options?: AssembleRuntimeOptions
): LocalRuntimeAssembly {
  const platform = normalizePlatform(options?.platform)
  const detectedRuntimes = options?.detectedRuntimes ?? []

  const pythonDeps = parseRequirements(files.requirementsTxt ?? null)
  const pkg = parsePackageJson(files.packageJson ?? null)
  const nodeDeps: NodeDependency[] = [
    ...Object.entries(pkg.dependencies ?? {}).map(([name, version]) => ({ name, version, dev: false })),
    ...Object.entries(pkg.devDependencies ?? {}).map(([name, version]) => ({ name, version, dev: true }))
  ]

  const needPython = pythonDeps.length > 0
  const needNode = pkg.parseOk && (nodeDeps.length > 0 || Boolean(pkg.scripts) || Boolean(pkg.engines))

  const officeToolchain = detectOfficeToolchain(pythonDeps, nodeDeps)

  const runtimes: LocalRuntimeBinding[] = []
  if (needPython) runtimes.push(bindRuntime('python', 'Python', detectedRuntimes, true))
  if (needNode) runtimes.push(bindRuntime('node', 'Node.js', detectedRuntimes, true))

  const warns: string[] = []
  if (needNode && pkg.engines?.node) {
    const nodeBinding = runtimes.find((rt) => rt.id === 'node')
    if (nodeBinding?.available && nodeBinding.version && !satisfiesEngine(nodeBinding.version, pkg.engines.node)) {
      warns.push(`Node ${nodeBinding.version} does not satisfy engines.node ${pkg.engines.node}`)
    }
  }

  const missing = runtimes.filter((rt) => !rt.available).map((rt) => rt.id)

  const commands: LocalRuntimeCommands = { prepare: [] }
  if (needPython) commands.prepare.push('python -m pip install -r requirements.txt')
  if (needNode) commands.prepare.push('npm install')
  if (officeToolchain) {
    const officeNode = NODE_OFFICE_OPS.some((op) => nodeDeps.some((d) => d.name.toLowerCase() === op))
    const officePython = PYTHON_OFFICE_OPS.some((op) => pythonDeps.some((d) => d.name.toLowerCase() === op))
    if (!officeNode && !officePython) {
      commands.prepare.push('# LibreOffice required for office-export skills; install it and re-run npm install')
    }
  }
  if (needNode && pkg.scripts?.test) commands.test = 'npm test'
  else if (needPython && pythonDeps.some((d) => d.name.toLowerCase() === 'pytest')) commands.test = 'python -m pytest'
  if (needNode && pkg.scripts?.start) commands.start = 'npm start'

  return {
    schemaVersion: ASSEMBLER_SCHEMA_VERSION,
    generatedAt: options?.nowMs ?? Date.now(),
    platform,
    runtimes,
    dependencies: { python: pythonDeps, node: nodeDeps },
    officeToolchain,
    commands,
    env: buildAssemblyEnv(options?.env),
    capability: {
      canRun: missing.length === 0,
      missing,
      warns
    }
  }
}
