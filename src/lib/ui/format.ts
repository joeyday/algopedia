export function formatTime(d: Date): string {
  return d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export function sizeDelta(size: number, prev: number | null | undefined): string {
  const d = size - (prev ?? 0);
  return d > 0 ? `+${d}` : String(d);
}

export const KIND_LABEL = { create: "Added", edit: "Edited", revert: "Restored" } as const;
