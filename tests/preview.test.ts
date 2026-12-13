// What the live preview shares with saving: the Markdown renderer and the way
// the name and aliases fields are read.
import { describe, expect, it } from 'vitest'
import { renderMarkdown } from '../src/lib/markdown'
import { previewNames } from '../src/lib/ui/preview-client'

describe('the shared Markdown renderer', () => {
  it('renders what a page shows, without raw HTML, images or disallowed links', () => {
    expect(renderMarkdown('## Hi\n\n**bold** [v](https://youtu.be/x)'))
      .toBe('<h2>Hi</h2>\n<p><strong>bold</strong> <a href="https://youtu.be/x" rel="ugc nofollow">v</a></p>\n')
    expect(renderMarkdown('<b>x</b> ![i](https://youtu.be/i.png)')).not.toMatch(/<b>|<img/)
    expect(renderMarkdown('[e](https://example.com)')).not.toContain('<a ')
  })
})

describe('previewNames', () => {
  it('cleans the name and aliases as a save does', () => {
    expect(previewNames('case', '  T   perm ', 'tee\r\n\r\n t PERM \nTee')).toEqual({ name: 'T perm', aliases: ['tee'] })
    expect(previewNames('set', 'Last Layer', 'last_layer\nLL')).toEqual({ name: 'Last Layer', aliases: ['LL'] })
    expect(previewNames('method', 'CFOP', 'cfop\nFridrich')).toEqual({ name: 'CFOP', aliases: ['Fridrich'] })
    expect(previewNames('set', ' ', 'LL')).toEqual({ name: '', aliases: ['LL'] })
  })
})
