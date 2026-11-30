import { DATABASE_URL } from "astro:env/server";
import { connect } from "./pg";

/** One pool per server process. Neon suspends when idle, so the first query after a quiet spell is slow. */
export const sql = connect(DATABASE_URL);
export type Sql = typeof sql;
