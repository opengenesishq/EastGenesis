import { knowledgeFact, factPassages } from './knowledge-facts'
import { knowledgeFocus } from './knowledge-focus'
import { knowledgePassages, knowledgeTerms, minimumCoverage } from './knowledge-passages'
import { knowledgeSelector, type KnowledgeTextEdges } from './knowledge-selectors'
import { knowledgeRelation, relationPassages } from './knowledge-relations'

/** Session chunks and authorized project sources must apply the same query
 * interpretation and evidence constraints before their independent ranking. */
export function knowledgeQuery(query: string) {
  const fact = knowledgeFact(query)
  const relation = fact ? undefined : knowledgeRelation(query)
  const focus = fact || relation ? undefined : knowledgeFocus(query)
  const terms = fact?.terms ?? relation?.terms ?? (focus?.parallel ? focus.terms : knowledgeTerms(query))
  const selector = knowledgeSelector(query)
  return {
    terms,
    focus,
    minimum: fact || relation ? terms.length : minimumCoverage(terms),
    passages(text: string, length: number, limit: number, ellipsis: string, edges?: KnowledgeTextEdges) {
      if (fact) return factPassages(text, fact, length, limit, ellipsis, selector, edges)
      if (relation) return relationPassages(text, relation, length, limit, ellipsis, selector, edges)
      return knowledgePassages(text, terms, length, limit, ellipsis, selector, edges)
    }
  }
}

export type KnowledgeQuery = ReturnType<typeof knowledgeQuery>
