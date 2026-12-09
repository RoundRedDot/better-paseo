import type { PaseoApi } from "@getpaseo/client";

const routeOwners = new WeakMap<PaseoApi, { hostOf: (agentId: string) => PaseoApi | undefined; base: PaseoApi }>();

/** Record how a routed board API (`routeAgentsApi`) finds the daemon that runs an agent, and the board's own API under it. */
export function setRouteOwner(routed: PaseoApi, hostOf: (agentId: string) => PaseoApi | undefined, base: PaseoApi): void {
  routeOwners.set(routed, { hostOf, base });
}

/**
 * The API of the daemon that runs `agentId`, itself and not a router: another
 * host's for its card on a routed board, else the board's own. For work that
 * reads more than the agent's own handle, such as listing its children: take
 * it when the work starts, and every later call goes to that daemon even if
 * the board changes meanwhile.
 */
export function ownerApi(paseo: PaseoApi, agentId: string): PaseoApi {
  const route = routeOwners.get(paseo);
  if (!route) return paseo;
  return route.hostOf(agentId) ?? route.base;
}
