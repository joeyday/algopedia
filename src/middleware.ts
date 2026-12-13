// Every request waits for the server's setup first (see `ready` in lib/server/db), so the synchronous helpers
// that read the table of stored case ids never run before it is loaded. Then a request that waited too long
// for a reanalysis gets a 503 with Retry-After, in place of an error page.
import { defineMiddleware, sequence } from 'astro:middleware'
import { ready } from './lib/server/db'
import { AnalysisPending } from './lib/server/reanalysis'
import { updatingResponse } from './lib/server/updating'

const setup = defineMiddleware(async (_context, next) => {
  await ready()
  return await next()
})

const updating = defineMiddleware(async (_context, next) => {
  try {
    return await next()
  } catch (error) {
    if (error instanceof AnalysisPending) return updatingResponse()
    throw error
  }
})

export const onRequest = sequence(setup, updating)
