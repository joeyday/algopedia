// Turns "analysis is still being updated" into a 503 with Retry-After, in place of an error page.
import { defineMiddleware } from 'astro:middleware'
import { AnalysisPending } from './lib/server/reanalysis'
import { updatingResponse } from './lib/server/updating'

export const onRequest = defineMiddleware(async (_context, next) => {
  try {
    return await next()
  } catch (error) {
    if (error instanceof AnalysisPending) return updatingResponse()
    throw error
  }
})
