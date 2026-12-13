// The server's one-time setup: a failure must not stick.
import { describe, expect, it } from 'vitest'
import { onceReady } from '../src/lib/server/ready'

describe('onceReady', () => {
  it('runs once, however many wait for it, and again for nobody after it has worked', async () => {
    let runs = 0
    const ready = onceReady(async () => { runs++; await new Promise((resolve) => setTimeout(resolve, 10)) })
    await Promise.all([ready(), ready(), ready()])
    await ready()
    expect(runs).toBe(1)
  })

  it('fails every call waiting for a run that fails, and tries again on the next call', async () => {
    let runs = 0
    let up = false
    const ready = onceReady(async () => {
      runs++
      await new Promise((resolve) => setTimeout(resolve, 10))
      if (!up) throw new Error('ECONNREFUSED')
    })
    const waiting = await Promise.allSettled([ready(), ready()])
    expect(waiting.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(runs).toBe(1) // both waited for the same run
    await expect(ready()).rejects.toThrow('ECONNREFUSED') // and a later call starts it over
    expect(runs).toBe(2)
    up = true
    await ready()
    expect(runs).toBe(3)
    await ready()
    expect(runs).toBe(3) // it worked, so it stays done
  })
})
