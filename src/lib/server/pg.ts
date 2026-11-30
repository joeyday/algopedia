import postgres from "postgres";

/**
 * A Postgres client with our conventions. Ids are bigint in the schema but
 * will never pass 2^53, so they're parsed as plain numbers.
 */
export function connect(url: string, options: { max?: number } = {}) {
  return postgres(url, {
    max: options.max ?? 5,
    idle_timeout: 30,
    onnotice: () => {},
    types: {
      bigint: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
    },
  });
}
