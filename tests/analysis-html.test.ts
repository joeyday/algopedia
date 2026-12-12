import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { analysisHtml } from '../src/lib/ui/analysis-html'
import { SET_ID } from '../src/lib/analyzer/sets'
import { nameSlug } from '../src/lib/method-names'
import { analysis as copy } from '../src/copy'

const facts = (html: string): string => /<dl class="facts">[\s\S]*?<\/dl>/.exec(html)?.[0] ?? ''

describe('analysisHtml Sets row', () => {
  it('links each set to its page by name, in order, labelled by its community name when known and the name it was built with otherwise', async () => {
    const result = await analyze("R U R' U R U2 R'")
    if (!result.ok) throw new Error(result.error)
    const sets = result.analysis.sets
    expect(sets.map((s) => s.id)).toContain(SET_ID.OLL)
    expect(sets.length).toBeGreaterThan(1)
    const html = analysisHtml(result, { setName: (id) => (id === SET_ID.OLL ? 'Orient & <Last> Layer' : undefined) })
    const row = sets
      .map((s) => s.id === SET_ID.OLL
        ? `<a href="/set/${nameSlug('Orient & <Last> Layer')}">Orient &amp; &lt;Last&gt; Layer</a>`
        : `<a href="/set/${s.name}">${s.name}</a>`)
      .join(', ')
    expect(facts(html)).toContain(`<dt>${copy.setsLabel}</dt><dd>${row}</dd>`)
  })

  it('leaves the no-sets text unlinked', async () => {
    const result = await analyze('R')
    const f = facts(analysisHtml(result))
    expect(f).toContain(`<dd>${copy.noSets}</dd>`)
    expect(f).not.toContain('<a ')
  })
})

describe('analysisHtml case links', () => {
  it('labels a case by its name and links it at what its canonical URL spells', async () => {
    const result = await analyze("R U R' U R U2 R'")
    if (!result.ok) throw new Error(result.error)
    const [first] = result.analysis.sets
    if (first === undefined) throw new Error('no set')
    const html = analysisHtml(result, { caseName: () => 'OLL 27', caseUrlName: () => '27' })
    expect(html).toContain(`<a href="/set/${first.name}/27">${copy.caseLink(first.caseId, 'OLL 27')}</a>`)
  })
})
