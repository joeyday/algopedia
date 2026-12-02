import postgres from 'postgres'

/**
 * A Postgres client with our conventions. Ids are bigint in the schema but
 * will never pass 2^53, so they're parsed as plain numbers.
 */
export function connect (url: string, options: { max?: number, searchPath?: string } = {}): postgres.Sql<{ bigint: number }> {
  return postgres(url, {
    max: options.max ?? 5,
    idle_timeout: 30,
    onnotice: () => {},
    // Sent when each connection starts, so it holds again after a reconnect. As an
    // option, since Neon ignores a bare search_path startup parameter.
    ...(options.searchPath !== undefined ? { connection: { options: `-c search_path=${options.searchPath}` } } : {}),
    types: {
      bigint: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) }
    }
  })
}

/** The one row a query always returns, such as an insert … returning or a count. */
export function onlyRow<T> (rows: readonly T[]): T {
  const [row] = rows
  if (row === undefined) throw new Error('Expected a row, but the query returned none.')
  return row
}
