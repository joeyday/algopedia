import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { analysisHtml } from '../src/lib/ui/analysis-html'
import { analysis as copy } from '../src/copy'

const facts = (html: string): string => /<dl class="facts">[\s\S]*?<\/dl>/.exec(html)?.[0] ?? ''

describe('analysisHtml Sets row', () => {
  it('links each set to its page, in order, labelled by name when known and id otherwise', async () => {
    const result = await analyze("R U R' U R U2 R'")
    if (!result.ok) throw new Error(result.error)
    const ids = result.analysis.sets.map((s) => s.id)
    expect(ids).toContain('OLL')
    expect(ids.length).toBeGreaterThan(1)
    const html = analysisHtml(result, { setName: (id) => (id === 'OLL' ? 'Orient & <Last> Layer' : undefined) })
    const row = ids
      .map((id) => `<a href="/set/${id}">${id === 'OLL' ? 'Orient &amp; &lt;Last&gt; Layer' : id}</a>`)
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
    expect(html).toContain(`<a href="/set/${first.id}/27">${copy.caseLink(first.caseId, 'OLL 27')}</a>`)
  })
})
