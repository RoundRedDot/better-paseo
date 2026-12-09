import type { PaseoApi } from "@getpaseo/client";

const routeOwners = new WeakMap<PaseoApi, (agentId: string) => PaseoApi | undefined>();

/** Record how a routed board API (`routeAgentsApi`) finds the daemon that runs an agent. */
export function setRouteOwner(routed: PaseoApi, hostOf: (agentId: string) => PaseoApi | undefined): void {
  routeOwners.set(routed, hostOf);
}

/**
 * The API of the daemon that runs `agentId`: another host's for its card on
 * a routed board, else `paseo` itself. For work that reads more than the
 * agent's own handle, such as listing its children: take it when the work
 * starts, so a board that changes meanwhile does not move it.
 */
export function ownerApi(paseo: PaseoApi, agentId: string): PaseoApi {
  return routeOwners.get(paseo)?.(agentId) ?? paseo;
}
