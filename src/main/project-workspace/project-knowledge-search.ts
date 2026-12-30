import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { knowledgePassages, knowledgeTerms } from '../../shared/knowledge-passages'
import { knowledgeSelector, type KnowledgeSelector } from '../../shared/knowledge-selectors'
import { knowledgeFocus, preferKnowledgeMatches } from '../../shared/knowledge-focus'
import type {
  ProjectKnowledgePreviewConnector,
  ProjectKnowledgeSearchConnectorError,
  ProjectKnowledgeSearchInput,
  ProjectKnowledgeSearchResult,
  ProjectKnowledgeSearchCitation,
  ProjectWorkspace
} from '../../shared/project-workspace-types'
import { connectorAuthorizationDigest, connectorEvidenceDigest, connectorResourceAvailability, connectorSupportsRead } from './connector-resource'
import {
  discoverProjectKnowledgeSources,
  projectResourceEgressPolicy,
  projectResourceIsEnabled
} from './resource-context'
import { openProjectWorkspaceStore } from './store'
import { createWorkflowEvidence } from '../task/workflow-ledger-api'
import { readProjectConnector } from './project-connector-read-adapter'
import {
  readProjectConnectorCache,
  writeProjectConnectorCache,
  type ProjectConnectorCachedRead
} from './project-connector-cache'
import { completeProjectConnectorRefresh } from './project-connector-lifecycle'

const DEFAULT_LIMIT = 8
const MAX_LIMIT = 20
const MAX_QUERY_CHARS = 512
const MAX_SNIPPET_CHARS = 320

export interface ProjectKnowledgeSearchEvidenceScope {
  goalId?: string
  workItemId?: string
  runId?: string
}

/**
 * Search only the bounded local sources registered to a Project. The returned
 * matches are transient snippets; each source version is also recorded in the
 * canonical Evidence ledger so later Result/Acceptance views can cite it.
 */
export async function searchProjectKnowledge(
  rootDir: string,
  input: ProjectKnowledgeSearchInput,
  evidenceScope: ProjectKnowledgeSearchEvidenceScope = {}
): Promise<ProjectKnowledgeSearchResult> {
  const projectId = requiredText(input.projectId, 'projectId')
  const query = normalizeQuery(input.query)
  const store = await openProjectWorkspaceStore(rootDir)
  const workspace = await store.getWorkspace(projectId)
  if (!workspace) throw new Error(`Project not found:${projectId}`)
  if (workspace.status !== 'active') throw new Error(`Project is not active:${projectId}`)

  const queryDigest = digestText(query)
  const evidenceScopeDigest = digestText(
    `${evidenceScope.goalId ?? ''}\0${evidenceScope.workItemId ?? ''}\0${evidenceScope.runId ?? ''}`
  )
  const searchedAt = Date.now()
  const focus = knowledgeFocus(query)
  const terms = focus?.parallel ? focus.terms : knowledgeTerms(query)
  const selector = knowledgeSelector(query)
  const limit = normalizeLimit(input.limit)
  if (!terms.length) {
    return {
      projectId, projectRevision: workspace.revision, query, queryDigest, searchedAt,
      results: [], connectors: connectorViews(workspace), connectorErrors: []
    }
  }
  const localCandidates = discoverProjectKnowledgeSources(workspace)
    .filter((source) => readableSource(workspace, source.resourceId))
    .flatMap(source => sourcePassages(source.content, terms, limit, selector, basename(source.path), query, source.truncated)
      .map(passage => ({ source, ...passage })))
  const sources = preferKnowledgeMatches(localCandidates, focus,
    row => row.score >= terms.length, row => row.snippet)
    .sort((left, right) => right.score - left.score || left.source.path.localeCompare(right.source.path))
    .slice(0, limit)

  const localResults: ProjectKnowledgeSearchCitation[] = []
  const recorded = new Set<string>()
  for (const { source, snippet, score } of sources) {
    const evidenceId = `project-knowledge:${projectId}:${queryDigest.slice(7)}:${evidenceScopeDigest.slice(7)}:${source.resourceId}:${source.digest}`
    // Evidence intentionally stores only stable source identity and version,
    // never the matched text or a user-provided query.
    if (!recorded.has(evidenceId)) await createWorkflowEvidence({
      evidenceId,
      projectId,
      ...(evidenceScope.goalId ? { goalId: evidenceScope.goalId } : {}),
      ...(evidenceScope.workItemId ? { workItemId: evidenceScope.workItemId } : {}),
      ...(evidenceScope.runId ? { runId: evidenceScope.runId } : {}),
      kind: 'research_source',
      title: `Project knowledge source: ${source.resourceId}`,
      summary: 'A Project-owned local knowledge source matched a bounded query.',
      contentDigest: source.digest,
      mediaType: 'text/plain',
      metadata: {
        resourceId: source.resourceId,
        resourceKind: source.resourceKind,
        sourceVersion: `sha256:${source.digest}`,
        queryDigest
      }
    }, rootDir, {
      source: 'runtime',
      verifier: 'project-knowledge-search',
      observedAt: Math.max(0, Math.floor(source.modifiedAt))
    })
    recorded.add(evidenceId)
    // Each quotation is independently numbered, backed by the same versioned
    // source evidence. Distant passages never get spliced into a single quote.
    localResults.push({
      resourceId: source.resourceId,
      resourceKind: source.resourceKind,
      path: source.path,
      source: source.path,
      version: `sha256:${source.digest}`,
      retrievedAt: searchedAt,
      contentDigest: `sha256:${source.digest}`,
      snippet,
      score,
      evidenceId
    })
  }

  const connectorResults: ProjectKnowledgeSearchCitation[] = []
  const connectorErrors: ProjectKnowledgeSearchConnectorError[] = []
  let connectorWorkspace = workspace
  for (const connectorResourceId of workspace.resources
    .filter((candidate) => candidate.kind === 'connector' && candidate.connector?.usage.includes('knowledge_source'))
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((resource) => resource.id)) {
    const resource = connectorWorkspace.resources.find((candidate) => candidate.id === connectorResourceId)
    if (!resource) continue
    if (!connectorSupportsRead(resource) || projectResourceEgressPolicy(resource) === 'deny') continue
    let liveCacheWritten = false
    try {
      let read = await validProjectConnectorCache(rootDir, connectorWorkspace, resource.id)
      if (!read) {
        const liveRead = await readProjectConnector(connectorWorkspace, resource.id, {
          operationId: `connector-search:${connectorWorkspace.id}:${resource.id}:${queryDigest}`
        })
        const current = await store.getWorkspace(connectorWorkspace.id)
        if (!current || current.revision !== connectorWorkspace.revision) {
          throw new Error('Project connector changed during read; result was discarded')
        }
        const currentResource = current.resources.find((candidate) => candidate.id === resource.id)
        if (!currentResource) throw new Error('Project connector was removed during read; result was discarded')
        const cached = await writeProjectConnectorCache(rootDir, current.id, resource.id, liveRead, {
          authorizationDigest: connectorAuthorizationDigest(currentResource)
        })
        liveCacheWritten = true
        if (!cached.citation.contentDigest) throw new Error('Connector cache citation is missing its content digest')
        connectorWorkspace = await completeProjectConnectorRefresh(rootDir, current.id, resource.id, {
          status: 'succeeded',
          citation: cached.citation,
          cache: {
            authorizationDigest: cached.authorizationDigest,
            contentDigest: cached.citation.contentDigest,
            bytes: cached.bytes,
            cachedAt: cached.cachedAt
          }
        }, { expectedRevision: current.revision })
        read = cached
        liveCacheWritten = false
      }
      const current = await store.getWorkspace(connectorWorkspace.id)
      if (!current || current.status !== 'active' || current.revision !== connectorWorkspace.revision) {
        throw new Error('Project connector changed during read; result was discarded')
      }
      const currentResource = current.resources.find((candidate) => candidate.id === resource.id)
      if (!currentResource || !connectorSupportsRead(currentResource) || projectResourceEgressPolicy(currentResource) === 'deny') {
        throw new Error('Project connector authorization changed during read; result was discarded')
      }
      const currentDigest = currentResource.connector?.lifecycle?.cache?.contentDigest
      if (currentDigest !== read.citation.contentDigest) {
        throw new Error('Project connector cache changed during read; result was discarded')
      }
      connectorWorkspace = current
      const passages = sourcePassages(read.data, terms, limit, selector)
      if (!passages.length || !read.citation.contentDigest) continue
      const evidenceId = `connector-search:${workspace.id}:${resource.id}:${queryDigest.slice(7)}:${evidenceScopeDigest.slice(7)}:${read.citation.contentDigest.slice(7)}:${read.citation.retrievedAt}`
      await createWorkflowEvidence({
        evidenceId,
        projectId: workspace.id,
        ...(evidenceScope.goalId ? { goalId: evidenceScope.goalId } : {}),
        ...(evidenceScope.workItemId ? { workItemId: evidenceScope.workItemId } : {}),
        ...(evidenceScope.runId ? { runId: evidenceScope.runId } : {}),
        kind: 'research_source',
        title: 'Project connector search source',
        summary: 'An authorized Project connector source matched a bounded query.',
        contentDigest: connectorEvidenceDigest(read.citation.contentDigest),
        mediaType: 'text/plain',
        metadata: {
          resourceId: resource.id,
          connectorId: resource.connector?.connectorId ?? 'generic',
          sourceVersion: read.citation.version,
          queryDigest
        }
      }, rootDir, {
        source: 'runtime',
        verifier: 'project-knowledge-search',
        observedAt: read.citation.retrievedAt
      })
      for (const { snippet, score } of passages) connectorResults.push({
        resourceId: resource.id,
        resourceKind: 'connector',
        path: read.citation.source,
        source: read.citation.source,
        version: read.citation.version,
        retrievedAt: read.citation.retrievedAt,
        contentDigest: read.citation.contentDigest,
        snippet,
        score,
        evidenceId
      })
    } catch (error) {
      if (liveCacheWritten) {
        await import('./project-connector-cache.js').then(({ purgeProjectConnectorCache }) =>
          purgeProjectConnectorCache(rootDir, connectorWorkspace.id, resource.id)
        ).catch(() => undefined)
      }
      connectorErrors.push({
        resourceId: resource.id,
        reason: connectorErrorReason(error)
      })
    }
  }

  // Recording evidence and refreshing connectors are asynchronous. A revoked
  // registration, closed project or newer revision invalidates the full batch.
  const current = await store.getWorkspace(projectId)
  if (!current || current.status !== 'active' || current.revision !== connectorWorkspace.revision) {
    throw new Error('Project resources changed during search; results were discarded')
  }
  const candidates = [...localResults, ...connectorResults]
  return {
    projectId: workspace.id,
    projectRevision: connectorWorkspace.revision,
    query,
    queryDigest,
    searchedAt,
    results: preferKnowledgeMatches(candidates, focus,
      result => result.score >= terms.length, result => result.snippet)
      .sort((left, right) => right.score - left.score || left.path.localeCompare(right.path))
      .slice(0, limit),
    connectors: connectorViews(connectorWorkspace),
    connectorErrors
  }
}

function readableSource(workspace: ProjectWorkspace, resourceId: string): boolean {
  const resource = workspace.resources.find((candidate) => candidate.id === resourceId)
  return Boolean(resource && projectResourceIsEnabled(resource) && projectResourceEgressPolicy(resource) !== 'deny')
}

function connectorViews(workspace: ProjectWorkspace): ProjectKnowledgePreviewConnector[] {
  return workspace.resources
    .filter((resource) => resource.kind === 'connector')
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((resource) => {
      const contract = resource.connector
      const availability = connectorResourceAvailability(resource)
      return {
        resourceId: resource.id,
        label: resource.label?.trim() || resource.id,
        ...(contract?.connectorId === undefined ? {} : { connectorId: contract.connectorId }),
        available: availability.available,
        ...(availability.reason ? { reason: availability.reason } : {}),
        authorization: contract?.authorization.status ?? 'revoked',
        enabled: contract?.lifecycle?.enabled !== false,
        refresh: contract?.lifecycle?.refresh ?? { status: 'idle' as const },
        ...(contract?.lifecycle?.autoRefresh ? { autoRefresh: contract.lifecycle.autoRefresh } : {}),
        cache: contract?.lifecycle?.cache ?? { status: 'empty' as const },
        ...(contract?.lifecycle?.revocation ? { revocation: contract.lifecycle.revocation } : {})
      }
    })
}

async function validProjectConnectorCache(
  rootDir: string,
  workspace: ProjectWorkspace,
  resourceId: string
): Promise<ProjectConnectorCachedRead | undefined> {
  const resource = workspace.resources.find((candidate) => candidate.id === resourceId)
  const lifecycle = resource?.connector?.lifecycle
  if (!resource || !connectorSupportsRead(resource) || lifecycle?.cache?.status !== 'ready') return undefined
  const cached = await readProjectConnectorCache(rootDir, workspace.id, resourceId)
  if (!cached || !cachedReadMatchesLifecycle(cached, lifecycle, resource)) {
    throw new Error('Project connector cache metadata does not match its lifecycle state')
  }
  return cached
}

function cachedReadMatchesLifecycle(
  cached: ProjectConnectorCachedRead,
  lifecycle: NonNullable<ProjectWorkspace['resources'][number]['connector']>['lifecycle'],
  resource: ProjectWorkspace['resources'][number]
): boolean {
  const citation = lifecycle?.refresh.latestCitation
  const cache = lifecycle?.cache
  return Boolean(
    citation && cache?.status === 'ready' &&
    cache.authorizationDigest === connectorAuthorizationDigest(resource) &&
    cached.authorizationDigest === cache.authorizationDigest &&
    cached.citation.contentDigest === cache.contentDigest &&
    cached.bytes === cache.bytes && cached.cachedAt === cache.cachedAt &&
    cached.citation.source === citation.source &&
    cached.citation.version === citation.version &&
    cached.citation.retrievedAt === citation.retrievedAt &&
    cached.citation.contentDigest === citation.contentDigest
  )
}

function normalizeQuery(value: unknown): string {
  if (typeof value !== 'string') throw new Error('knowledge query is required')
  const query = value.trim().replace(/\s+/g, ' ')
  if (!query) throw new Error('knowledge query is required')
  if (query.length > MAX_QUERY_CHARS) throw new Error(`knowledge query exceeds ${MAX_QUERY_CHARS} characters`)
  return query
}

function normalizeLimit(value: unknown): number {
  if (value === undefined) return DEFAULT_LIMIT
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('knowledge search limit must be a positive integer')
  }
  return Math.min(MAX_LIMIT, value)
}

function sourcePassages(
  content: string, terms: string[], limit: number, selector?: KnowledgeSelector, file?: string, query?: string,
  truncated?: boolean
) {
  const passages = knowledgePassages(content, terms, MAX_SNIPPET_CHARS, limit, '...', selector, { cutsTokenAfter: truncated })
  // Keep explicit filename lookup, without matching unrelated parent directory
  // names or letting a repeated term outrank a more complete quotation.
  const name = file?.normalize('NFC').toLowerCase()
  const lookup = query?.normalize('NFC').toLowerCase()
  if (!passages.length && name && (name === lookup || name.replace(/\.[^.]+$/, '') === lookup)) {
    const end = MAX_SNIPPET_CHARS - Number(/[\uD800-\uDBFF]/.test(content[MAX_SNIPPET_CHARS - 1]))
    const snippet = content.slice(0, end).replace(/\s+/g, ' ').trim() + (content.length > end ? '...' : '')
    return [{ snippet, score: terms.length }]
  }
  // Compactness only breaks ties, never outweighing one additional distinct term.
  return passages.map(({ snippet, coverage, first, last }) => ({
    snippet, score: coverage + 1 / (last - first + 1)
  }))
}

function digestText(value: string): string {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`
}

function connectorErrorReason(error: unknown): string {
  if (!(error instanceof Error)) return 'Connector read failed'
  const message = error.message.trim()
  return message && message.length <= 160 ? message : 'Connector read failed'
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`)
  return value.trim()
}
