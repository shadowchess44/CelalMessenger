import type { Data } from "./db";

export function decryptedPreviewKey(data: Data): string {
  return Object.entries(data.messages)
    .map(([chatId, list]) => `${chatId}:${list.length}:${list.at(-1)?.id ?? ""}:${list.at(-1)?.deleted ?? false}`)
    .join("|");
}
