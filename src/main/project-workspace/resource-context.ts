import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type {
  OutboundContextItemView,
  OutboundDataClass,
  ProjectKnowledgePreviewSource,
  ProjectResource,
  ProjectResourceEgressPolicy,
  ProjectWorkspace
} from '../../shared/project-workspace-types'
import type { SessionMeta } from '../../shared/types'
import { openProjectWorkspaceStore } from './store'
import { boundedResourceText, ProjectResourcePrompt } from './resource-prompt'
import { connectorAuthorizationDigest, connectorResourceAvailability } from './connector-resource'
import { readProjectConnectorCache } from './project-connector-cache'

const MAX_DISCOVERED_FILES = 24
const MAX_SOURCE_BYTES = 1024 * 1024
const KNOWLEDGE_DIRECTORIES = ['docs', 'knowledge', 'notes', 'references', 'resources'] as const
const ROOT_SOURCE_NAMES = [
  'AGENTS.md',
  'caogen.md',
  '.caogen.md',
  'README.md',
  'README.zh.md',
  'STATUS.md'
] as const

interface LocalResourceRoot {
  resource: ProjectResource
  rootPath: string
  filePath?: string
  excludedPaths: readonly string[]
}

export interface ProjectKnowledgeSource {
  resourceId: string
  resourceKind: ProjectResource['kind']
  path: string
  digest: string
  bytes: number
  modifiedAt: number
  truncated: boolean
  content: string
}

export interface ProjectResourceContext {
  projectId?: string
  projectRevision?: number
  projectPolicyDigest?: string
  prompt: string
  promptDigest?: string
  /** Same bounded source material without this read's generated clock line. */
  sourceContentDigest?: string
  items: OutboundContextItemView[]
}

/**
 * Builds a bounded, source-labelled Project context for every engine. Resource
 * registration remains the authority boundary; discovery never scans outside
 * the local roots explicitly attached to the active Project.
 */
export async function buildProjectResourceContextPrompt(
  meta: Pick<SessionMeta, 'projectId' | 'workspaceId'>,
  rootDir: string
): Promise<string> {
  return (await buildProjectResourceContext(meta, rootDir)).prompt
}

/** Builds the Provider prompt and its content-free policy projection together. */
export async function buildProjectResourceContext(
  meta: Pick<SessionMeta, 'projectId' | 'workspaceId'>,
  rootDir: string
): Promise<ProjectResourceContext> {
  const canonicalProjectId = meta.workspaceId
  const projectId = canonicalProjectId ?? meta.projectId
  if (!projectId) return { prompt: '', items: [] }
  const store = await openProjectWorkspaceStore(rootDir)
  const workspace = await store.getWorkspace(projectId)
  if (!workspace || workspace.status !== 'active') {
    // A legacy path Project does not claim a canonical policy revision. An
    // explicit Workspace does, so keep its id and let preflight fail closed.
    return canonicalProjectId ? { projectId, prompt: '', items: [] } : { prompt: '', items: [] }
  }

  return (await assembleProjectResourceContext(workspace, rootDir)).context
}

/** Project preview needs filenames, while the outbound manifest must not
 * acquire those extra paths. Both projections use the same source reads. */
export async function assembleProjectResourceContext(workspace: ProjectWorkspace, rootDir: string): Promise<{
  context: ProjectResourceContext
  previewSources: ProjectKnowledgePreviewSource[]
}> {
  if (workspace.status !== 'active') throw new Error('Project is not active')
  const previewSources: ProjectKnowledgePreviewSource[] = []
  const sources = discoverProjectKnowledgeSources(workspace)
  const external = workspace.resources.filter((resource) =>
    (resource.kind === 'connector' || resource.kind === 'url') && projectResourceIsEnabled(resource))
  const sourceIds = new Set(sources.map((source) => source.resourceId))
  const items = excludedResourceContextItems(workspace, sourceIds)

  const retrievedAt = new Date().toISOString()
  const heading = `# EastGenesis Project Resources\nProject: ${workspace.name} (${workspace.id})`
  const readTime = `Retrieved at: ${retrievedAt}`
  const budget = new ProjectResourcePrompt([
    heading,
    readTime,
    'Only the sources registered to this Project are listed here. Do not infer access to another Project or to an unlisted source.'
  ].join('\n'))

  for (const source of sources) {
    const preview = appendKnowledgeSourceContext(workspace, source, items, budget)
    if (preview) previewSources.push(preview)
  }

  for (const resource of external) {
    await appendExternalResourceContext(rootDir, workspace, resource, items, budget)
  }

  const prompt = budget.prompt
  // Only omit our own retrieval clock. Source paths, modification times,
  // cached citations and even lookalike lines in a document remain bound.
  const content = prompt && heading + prompt.slice(heading.length + 1 + readTime.length)
  const context: ProjectResourceContext = {
    projectId: workspace.id,
    projectRevision: workspace.revision,
    projectPolicyDigest: projectResourcePolicyDigest(workspace),
    prompt,
    promptDigest: prompt ? `sha256:${createHash('sha256').update(prompt).digest('hex')}` : undefined,
    sourceContentDigest: content ? `sha256:${createHash('sha256').update(content).digest('hex')}` : undefined,
    items
  }
  return { context, previewSources }
}

function excludedResourceContextItems(
  workspace: ProjectWorkspace,
  sourceIds: Set<string>
): OutboundContextItemView[] {
  const items: OutboundContextItemView[] = []
  for (const resource of [...workspace.resources].sort((left, right) => left.id.localeCompare(right.id))) {
    const dataClass = projectResourceDataClass(resource)
    const egressPolicy = projectResourceEgressPolicy(resource)
    if (!projectResourceIsEnabled(resource)) {
      const availability = resource.kind === 'connector' ? connectorResourceAvailability(resource) : undefined
      items.push(resourceContextItem(resource, dataClass, egressPolicy, 'excluded',
        availability?.reason || 'Resource is disabled or revoked'))
    } else if (egressPolicy === 'deny') {
      const reason = dataClass === 'S3'
        ? 'S3 resources never enter Provider context'
        : 'Resource is configured as no-egress'
      items.push(resourceContextItem(resource, dataClass, egressPolicy, 'excluded', reason))
    } else if (!sourceIds.has(resource.id) && resource.kind !== 'connector' && resource.kind !== 'url') {
      items.push(resourceContextItem(resource, dataClass, egressPolicy, 'excluded',
        'No readable bounded context was discovered'))
    }
  }
  return items
}

function appendKnowledgeSourceContext(
  workspace: ProjectWorkspace,
  source: ProjectKnowledgeSource,
  items: OutboundContextItemView[],
  budget: ProjectResourcePrompt
): ProjectKnowledgePreviewSource | undefined {
  const resource = workspace.resources.find((candidate) => candidate.id === source.resourceId)
  if (!resource) return
  const { resourceId, resourceKind, path, digest, modifiedAt, bytes, truncated } = source
  const usage = budget.append([
    `## ${basename(path)}`,
    `source: ${path}`,
    `resourceId: ${resourceId}`,
    `resourceKind: ${resourceKind}`,
    `version: sha256:${digest}`,
    `modifiedAt: ${new Date(modifiedAt).toISOString()}`
  ], source)
  items.push({
    id: `resource:${source.resourceId}:sha256:${source.digest}`,
    kind: 'project_resource',
    label: resource.label?.trim() || resource.kind,
    dataClass: projectResourceDataClass(resource),
    egressPolicy: projectResourceEgressPolicy(resource),
    decision: 'included',
    resourceId: source.resourceId,
    bytes: source.bytes,
    digest: `sha256:${source.digest}`,
    ...usage,
    ...(usage.promptCoverage === 'omitted' ? { reason: 'Project prompt limit reached before this source' }
      : usage.promptCoverage === 'partial' ? { reason: 'Content is bounded and truncated before dispatch' } : {})
  })
  return { resourceId, resourceKind, path, digest, modifiedAt, bytes, truncated, ...usage }
}

async function appendExternalResourceContext(
  rootDir: string,
  workspace: ProjectWorkspace,
  resource: ProjectResource,
  items: OutboundContextItemView[],
  budget: ProjectResourcePrompt
): Promise<void> {
  const dataClass = projectResourceDataClass(resource)
  const egressPolicy = projectResourceEgressPolicy(resource)
  if (egressPolicy === 'deny') return
  const lifecycle = resource.connector?.lifecycle
  const cacheState = lifecycle?.cache
  const canInjectConnectorCache = resource.kind === 'connector' &&
    resource.connector?.authorization.status === 'active' &&
    lifecycle?.enabled !== false &&
    cacheState?.status === 'ready' &&
    resource.connector.usage.some((usage) => usage === 'resource' || usage === 'knowledge_source')
  if (canInjectConnectorCache) {
    try {
      const cached = await readProjectConnectorCache(rootDir, workspace.id, resource.id)
      const citation = lifecycle?.refresh.latestCitation
      if (!cached || !citation ||
          cached.authorizationDigest !== connectorAuthorizationDigest(resource) ||
          cached.authorizationDigest !== cacheState.authorizationDigest ||
          cached.citation.contentDigest !== cacheState.contentDigest ||
          cached.bytes !== cacheState.bytes || cached.cachedAt !== cacheState.cachedAt ||
          cached.citation.source !== citation.source || cached.citation.version !== citation.version ||
          cached.citation.retrievedAt !== citation.retrievedAt ||
          cached.citation.contentDigest !== citation.contentDigest) {
        throw new Error('Connector cache metadata does not match its lifecycle state')
      }
      const content = boundedResourceText(cached.data)
      const usage = budget.append([
        `## ${resource.label?.trim() || resource.kind}`,
        `resourceId: ${resource.id}`,
        'resourceKind: connector',
        `source: ${cached.citation.source}`,
        `version: ${cached.citation.version}`,
        `retrievedAt: ${new Date(cached.citation.retrievedAt).toISOString()}`,
        `contentDigest: ${cached.citation.contentDigest}`
      ], { content, bytes: cached.bytes, truncated: content.length < cached.data.length })
      items.push({
        id: `resource:${resource.id}:${cached.citation.contentDigest}`,
        kind: 'project_resource',
        label: resource.label?.trim() || resource.kind,
        dataClass,
        egressPolicy,
        decision: 'included',
        resourceId: resource.id,
        bytes: cached.bytes,
        digest: cached.citation.contentDigest,
        ...usage,
        ...(usage.promptCoverage === 'omitted' ? { reason: 'Project prompt limit reached before this connector' }
          : usage.promptCoverage === 'partial' ? { reason: 'Connector cache content is bounded and truncated before dispatch' } : {})
      })
      return
    } catch {
      items.push(resourceContextItem(
        resource,
        dataClass,
        egressPolicy,
        'excluded',
        'Connector cache is unavailable or failed integrity validation'
      ))
      return
    }
  }
  const connectorLines = resource.kind === 'connector' && resource.connector
    ? [
        `connectorVersion: ${resource.connector.version}`,
        `usage: ${resource.connector.usage.join(', ')}`,
        `capabilities: ${resource.connector.capabilities.join(', ')}`,
        `dataDirection: ${resource.connector.dataDirection}`,
        `authorizationSubject: ${resource.connector.authorization.subject}`,
        `authorizationPrincipal: ${resource.connector.authorization.principalId}`,
        `authorizationScopes: ${resource.connector.authorization.scopes.join(', ')}`,
        `writePolicy: effect_required/${resource.connector.writePolicy.reconciliation}`
      ]
    : []
  const usage = budget.append([
    `## ${resource.label?.trim() || resource.kind}`,
    `resourceId: ${resource.id}`,
    `resourceKind: ${resource.kind}`,
    `source: ${sanitizedExternalLocation(resource)}`,
    ...connectorLines,
    'availability: registered metadata only; use the authorized connector runtime to retrieve content and preserve source/version/retrievedAt evidence.'
  ])
  items.push({
    ...resourceContextItem(resource, dataClass, egressPolicy, 'included', usage.promptCoverage === 'omitted'
      ? 'Project prompt limit reached before this metadata'
      : 'Registered metadata only; connector content is not injected here'),
    ...usage
  })
}

export function discoverProjectKnowledgeSources(workspace: ProjectWorkspace): ProjectKnowledgeSource[] {
  const roots = resolveLocalResourceRoots(workspace)
  const candidates = new Map<string, LocalResourceRoot>()
  for (const root of roots) {
    // Registering one file never grants its parent, even for conventional
    // project filenames. Preview, retrieval and prompt assembly share this rule.
    if (root.filePath) {
      addCandidate(candidates, root.filePath, root)
      continue
    }
    for (const name of ROOT_SOURCE_NAMES) addCandidate(candidates, join(root.rootPath, name), root)
    for (const directoryName of KNOWLEDGE_DIRECTORIES) {
      discoverDirectoryFiles(join(root.rootPath, directoryName), root, candidates)
    }
  }
  addRulesReference(workspace, roots, candidates)

  return [...candidates.entries()]
    .sort(([left], [right]) => sourcePriority(left) - sourcePriority(right) || left.localeCompare(right))
    .slice(0, MAX_DISCOVERED_FILES)
    .flatMap(([path, root]) => {
      const source = readKnowledgeSource(path, root)
      return source ? [source] : []
    })
}

function resolveLocalResourceRoots(workspace: ProjectWorkspace): LocalResourceRoot[] {
  const roots: LocalResourceRoot[] = []
  const local = workspace.resources.filter(resource =>
    resource.path?.trim() && ['directory', 'repository', 'file_set', 'knowledge_base'].includes(resource.kind)
  ).map(resource => ({
    resource,
    requested: resolve(resource.path!),
    policy: projectResourceIsEnabled(resource) ? projectResourceEgressPolicy(resource) : 'deny'
  }))
  // A broader, overlapping registration must not silently override a narrower
  // restriction. Resolve the excluded names lexically, without opening them.
  const denied = local.filter(item => item.policy === 'deny').map(item => item.requested)
  const restricted = local.filter(item => item.policy !== 'allow').map(item => item.requested)
  for (const { resource, requested, policy } of local) {
    if (policy === 'deny') continue
    const exclusions = policy === 'local_only' ? denied : restricted
    if (exclusions.some(path => pathWithinRoot(requested, path))) continue
    try {
      const info = lstatSync(requested)
      if (info.isSymbolicLink()) continue
      const canonical = realpathSync(requested)
      // An ancestor may resolve through a mount point. Compare excluded children
      // with the same canonical root used by discovery, without reading them.
      const excludedPaths = exclusions.map(path => pathWithinRoot(path, requested)
        ? resolve(canonical, relative(requested, path)) : path)
      if (info.isDirectory()) roots.push({ resource, rootPath: canonical, excludedPaths })
      else if (info.isFile()) roots.push({ resource, rootPath: dirname(canonical), filePath: canonical, excludedPaths })
    } catch {
      // Optional and stale Resources stay visible in Studio but are not injected.
    }
  }
  return roots
}

function allowedPath(path: string, root: LocalResourceRoot): boolean {
  if (root.filePath ? path !== root.filePath : !pathWithinRoot(path, root.rootPath)) return false
  return !root.excludedPaths.some(excluded => pathWithinRoot(path, excluded))
}

function discoverDirectoryFiles(
  directoryPath: string,
  root: LocalResourceRoot,
  candidates: Map<string, LocalResourceRoot>
): void {
  try {
    if (!allowedPath(directoryPath, root)) return
    const canonicalDirectory = realpathSync(directoryPath)
    if (!allowedPath(canonicalDirectory, root) || lstatSync(directoryPath).isSymbolicLink()) return
    for (const entry of readdirSync(canonicalDirectory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name))) {
      if (!entry.isFile() || entry.isSymbolicLink() || !isKnowledgeFileName(entry.name)) continue
      addCandidate(candidates, join(canonicalDirectory, entry.name), root)
      if (candidates.size >= MAX_DISCOVERED_FILES * 3) return
    }
  } catch {
    // A missing or unreadable conventional knowledge directory is expected.
  }
}

function addRulesReference(
  workspace: ProjectWorkspace,
  roots: LocalResourceRoot[],
  candidates: Map<string, LocalResourceRoot>
): void {
  const rulesRef = workspace.rulesRef?.trim()
  if (!rulesRef) return
  for (const root of roots) {
    if (root.filePath) continue
    const candidate = isAbsolute(rulesRef) ? resolve(rulesRef) : resolve(root.rootPath, rulesRef)
    if (!allowedPath(candidate, root)) continue
    addCandidate(candidates, candidate, root)
    return
  }
}

function addCandidate(
  candidates: Map<string, LocalResourceRoot>,
  requestedPath: string,
  root: LocalResourceRoot
): void {
  try {
    if (!isKnowledgeFileName(basename(requestedPath)) || !allowedPath(requestedPath, root)) return
    const info = lstatSync(requestedPath)
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SOURCE_BYTES) return
    const canonical = realpathSync(requestedPath)
    if (!allowedPath(canonical, root) || candidates.get(canonical)?.filePath) return
    candidates.set(canonical, root)
  } catch {
    // Discovery is best effort; authorization stays fail-closed.
  }
}

function readKnowledgeSource(path: string, root: LocalResourceRoot): ProjectKnowledgeSource | undefined {
  try {
    const info = lstatSync(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SOURCE_BYTES) return undefined
    const canonical = realpathSync(path)
    if (!allowedPath(canonical, root)) return undefined
    const bytes = readFileSync(canonical)
    const original = bytes.toString('utf8')
    const content = boundedResourceText(original)
    if (!content.trim()) return undefined
    return {
      resourceId: root.resource.id,
      resourceKind: root.resource.kind,
      path: canonical,
      digest: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      modifiedAt: info.mtimeMs,
      truncated: content.length < original.length,
      content
    }
  } catch {
    return undefined
  }
}

function pathWithinRoot(candidate: string, root: string): boolean {
  const child = relative(root, candidate)
  return child === '' || (!child.startsWith('..') && !isAbsolute(child))
}

function isKnowledgeFileName(name: string): boolean {
  const lower = name.toLowerCase()
  return extname(lower) === '.md' || extname(lower) === '.txt' || extname(lower) === '.rst'
}

export function projectResourceIsEnabled(resource: ProjectResource): boolean {
  if (resource.kind === 'connector') return connectorResourceAvailability(resource).available
  return resource.metadata?.disabled !== true && resource.metadata?.revokedAt === undefined
}

export function projectResourceDataClass(resource: ProjectResource): OutboundDataClass {
  const value = resource.dataClass
  if (value === 'S0' || value === 'S1' || value === 'S2' || value === 'S3' || value === 'S4') return value
  return resource.kind === 'connector' || resource.kind === 'url' ? 'S1' : 'S2'
}

export function projectResourceEgressPolicy(resource: ProjectResource): ProjectResourceEgressPolicy {
  if (projectResourceDataClass(resource) === 'S3') return 'deny'
  const value = resource.egressPolicy
  return value === 'local_only' || value === 'deny' ? value : 'allow'
}

/**
 * Guard the connector read boundary before any credential lease, DNS lookup,
 * or network request. Keep this check in the resource policy module so direct
 * adapter calls and lifecycle orchestration use the same S3/deny rule.
 */
export function assertProjectConnectorReadEgressAllowed(resource: ProjectResource): void {
  if (projectResourceEgressPolicy(resource) === 'deny') {
    throw new Error('Project connector read is blocked by the resource egress policy.')
  }
}

export function projectResourcePolicyDigest(workspace: ProjectWorkspace): string {
  const projection = [...workspace.resources]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((resource) => ({
      id: resource.id,
      enabled: projectResourceIsEnabled(resource),
      dataClass: projectResourceDataClass(resource),
      egressPolicy: projectResourceEgressPolicy(resource),
      connector: resource.kind === 'connector' ? resource.connector : undefined
    }))
  return `sha256:${createHash('sha256').update(JSON.stringify({
    projectId: workspace.id,
    projectRevision: workspace.revision,
    projectStatus: workspace.status,
    resources: projection
  })).digest('hex')}`
}

function resourceContextItem(
  resource: ProjectResource,
  dataClass: OutboundDataClass,
  egressPolicy: ProjectResourceEgressPolicy,
  decision: OutboundContextItemView['decision'],
  reason: string
): OutboundContextItemView {
  return {
    id: `resource:${resource.id}`,
    kind: resource.kind === 'connector' || resource.kind === 'url'
      ? 'project_resource_metadata'
      : 'project_resource',
    label: resource.label?.trim() || resource.kind,
    dataClass,
    egressPolicy,
    decision,
    resourceId: resource.id,
    reason
  }
}

function sourcePriority(path: string): number {
  const name = basename(path).toLowerCase()
  const ruleIndex = ROOT_SOURCE_NAMES.findIndex((candidate) => candidate.toLowerCase() === name)
  return ruleIndex >= 0 ? ruleIndex : ROOT_SOURCE_NAMES.length
}

function sanitizedExternalLocation(resource: ProjectResource): string {
  if (!resource.uri) return resource.label?.trim() || resource.id
  try {
    const url = new URL(resource.uri)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return resource.label?.trim() || resource.id
  }
}
