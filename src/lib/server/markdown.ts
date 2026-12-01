// Community text: Markdown with no raw HTML, no images, and links only to
// allowlisted sites, all marked rel="ugc nofollow".
import MarkdownIt from 'markdown-it'
import { at } from '../at'
import allowlistText from '../../../config/link-allowlist.txt?raw'

const ALLOWED_HOSTS = allowlistText
  .split('\n').map((l) => l.replace(/#.*/, '').trim().toLowerCase()).filter(Boolean)

export function isAllowedLink (href: string): boolean {
  if (href.startsWith('/') && !href.startsWith('//')) return true
  let url: URL
  try { url = new URL(href) } catch { return false }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  const host = url.hostname.toLowerCase()
  return ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h))
}

const md = new MarkdownIt({ html: false, linkify: false, typographer: false })
md.disable(['image'])
md.validateLink = (url) => isAllowedLink(url)
const defaultLinkOpen = md.renderer.rules.link_open ?? ((t, i, o, _e, s) => s.renderToken(t, i, o))
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  at(tokens, idx).attrSet('rel', 'ugc nofollow')
  return defaultLinkOpen(tokens, idx, options, env, self)
}

export function renderMarkdown (body: string): string {
  return md.render(body)
}

/** Links in the text that aren't allowed, so an edit can be rejected with a clear message. */
export function disallowedLinks (body: string): string[] {
  const bad = new Set<string>()
  // Parse with a permissive copy so rejected links still show up as links.
  const probe = new MarkdownIt({ html: false, linkify: true })
  probe.validateLink = () => true
  const walk = (tokens: ReturnType<typeof probe.parse>): void => {
    for (const t of tokens) {
      if (t.type === 'link_open') { const href = String(t.attrGet('href') ?? ''); if (!isAllowedLink(href)) bad.add(href) }
      if (t.children != null) walk(t.children)
    }
  }
  walk(probe.parse(body, {}))
  return [...bad]
}
