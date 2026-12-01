import { describe, expect, it } from 'vitest'
import { analyze } from '../src/lib/analyzer'
import { analysisHtml } from '../src/lib/ui/analysis-html'
import { analysis as copy } from '../src/copy'

const facts = (html: string): string => /<dl class="facts">[\s\S]*?<\/dl>/.exec(html)?.[0] ?? ''

describe('analysisHtml Sets row', () => {
  it('links each set to its page, labelled by name when known and id otherwise', async () => {
    const result = await analyze("R U R' U R U2 R'")
    const html = analysisHtml(result, { setName: (id) => (id === 'OLL' ? 'Orient <Last> Layer' : undefined) })
    const f = facts(html)
    expect(f).toContain('<a href="/set/OLL">Orient &lt;Last&gt; Layer</a>')
    expect(f).toContain('<a href="/set/ZBLL">ZBLL</a>')
    expect(f).toMatch(/<\/a>, <a href="\/set\//)
  })

  it('leaves the no-sets text unlinked', async () => {
    const result = await analyze('R')
    const f = facts(analysisHtml(result))
    expect(f).toContain(`<dd>${copy.noSets}</dd>`)
    expect(f).not.toContain('<a ')
  })
})
