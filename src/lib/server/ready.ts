// A one-time asynchronous setup that a failure doesn't spoil: the first call starts it, calls
// meanwhile wait for the same run, and if it fails every waiting call gets the error and the
// next call starts it over. (A module-level `await` would keep the first failure for good,
// and a request that came before the database was up, or before a migration had run, would
// fail for as long as the process lived.)
export function onceReady (load: () => Promise<void>): () => Promise<void> {
  let loading: Promise<void> | undefined
  return async () => {
    loading ??= load().catch((e: unknown) => {
      loading = undefined
      throw e
    })
    await loading
  }
}
