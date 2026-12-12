/** Daemon agent IDs never contain a slash. A retry under the same child ID gets a fresh key. */
export function subagentReadKey(parentId: string, failure: { id: string; updatedAt: string }): string {
  return parentId + "/" + JSON.stringify([failure.id, failure.updatedAt]);
}
