// Who may write what, right now: the kill switch, page protection and rate
// limits (see "Abuse controls" in docs/design-spec.md).
import { EDITING_DISABLED, IP_HASH_KEY, TRUSTED_PROXY_HOPS } from "astro:env/server";
import protectedText from "../../../config/protected-pages.txt?raw";
import { recentWritesFrom } from "./algs";
import { sql } from "./db";
import { clientIp, hashIp, type IpHashes } from "./ip";

const PROTECTED = new Set(
  protectedText.split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean),
);

export const LIMITS = {
  editsPer10Min: 20,
  newAlgsPerHour: 10,
  bodyMaxChars: 50_000,
  summaryMaxChars: 200,
};

export const editingDisabled = () => EDITING_DISABLED;
export const isProtected = (canonical: string) => PROTECTED.has(canonical);

export function editorHashes(request: Request, clientAddress: string): IpHashes {
  return hashIp(clientIp(request, clientAddress, TRUSTED_PROXY_HOPS), IP_HASH_KEY);
}

/** A reason the write is refused, or undefined if it may go ahead. */
export async function writeRefusal(editor: IpHashes, kind: "create" | "edit"): Promise<string | undefined> {
  if (EDITING_DISABLED) return "Editing is turned off for now. Please try again later.";
  if ((await recentWritesFrom(sql, editor.ipHash, "any", 10)) >= LIMITS.editsPer10Min) {
    return "You’ve made a lot of changes in the last few minutes. Please wait a bit and try again.";
  }
  if (kind === "create" && (await recentWritesFrom(sql, editor.ipHash, "create", 60)) >= LIMITS.newAlgsPerHour) {
    return "You’ve added a lot of algs in the last hour. Please wait a bit and try again.";
  }
  return undefined;
}
