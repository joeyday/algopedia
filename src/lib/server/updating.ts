import { SITE_NAME, updating } from '../../copy'
import { RETRY_AFTER_SECONDS } from './reanalysis'

const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The 503 a request gets when it waited too long for a reanalysis. */
export function updatingResponse (): Response {
  const title = `${updating.title} · ${SITE_NAME}`
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escape(title)}</title>
</head>
<body>
<h1>${escape(updating.title)}</h1>
<p>${escape(updating.message)}</p>
</body>
</html>
`
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': String(RETRY_AFTER_SECONDS), 'Cache-Control': 'no-store' }
  })
}
