// Match the open agent tab in sampleCards.
const layout = { tabs: [{ panelId: "paseo/agent", params: { agentId: "sample-running" } }] };

export function useWorkspaceLayout(_id: string, select?: (state: typeof layout) => unknown) {
  return select ? select(layout) : { open() { throw new Error("Unexpected workspace open"); } };
}
