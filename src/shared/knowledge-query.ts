import { knowledgeFact, factPassages } from './knowledge-facts'
import { knowledgeFocus } from './knowledge-focus'
import { knowledgePassages, knowledgeTerms, minimumCoverage } from './knowledge-passages'
import { knowledgeSelector, type KnowledgeTextEdges } from './knowledge-selectors'

/** Session chunks and authorized project sources must apply the same query
 * interpretation and evidence constraints before their independent ranking. */
export function knowledgeQuery(query: string) {
  const fact = knowledgeFact(query)
  const focus = fact ? undefined : knowledgeFocus(query)
  const terms = fact?.terms ?? (focus?.parallel ? focus.terms : knowledgeTerms(query))
  const selector = knowledgeSelector(query)
  return {
    terms,
    focus,
    minimum: fact ? terms.length : minimumCoverage(terms),
    passages(text: string, length: number, limit: number, ellipsis: string, edges?: KnowledgeTextEdges) {
      return fact
        ? factPassages(text, fact, length, limit, ellipsis, selector, edges)
        : knowledgePassages(text, terms, length, limit, ellipsis, selector, edges)
    }
  }
}

export type KnowledgeQuery = ReturnType<typeof knowledgeQuery>
