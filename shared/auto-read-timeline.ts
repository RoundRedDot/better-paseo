/** Stored projections never advertise streaming. A positive snapshot can still become stale before a read. */
export function canAutoReadTimeline(agent: { status: string; capabilities?: { supportsStreaming?: boolean } | null }): boolean {
  return agent.status !== "closed" && agent.capabilities?.supportsStreaming === true;
}
