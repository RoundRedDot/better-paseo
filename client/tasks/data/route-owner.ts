import type { PaseoApi } from "@getpaseo/client";
import type { TaskHost } from "../model";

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

/** Each other host's API, by the host object its cards carry (`useAllHostsBoard` makes one per host state). */
const hostApis = new WeakMap<TaskHost, PaseoApi>();

export function setHostApi(host: TaskHost, api: PaseoApi): void {
  hostApis.set(host, api);
}

export function hostApi(host: TaskHost): PaseoApi | undefined {
  return hostApis.get(host);
}

/** Only the client registered for this exact host may cancel its turn. */
export function remoteCancel(host: TaskHost, id: string): (() => Promise<void>) | undefined {
  if (host.local || !host.online || host.writable === false) return;
  const agent = hostApi(host)?.agents.ref(id);
  if (!agent || !("cancel" in agent) || typeof agent.cancel !== "function") return;
  return agent.cancel.bind(agent);
}

/**
 * The API of the daemon that runs a card's agent, from the card itself: the
 * host it carries names its daemon, so a card drawn in this render reads and
 * acts on the daemon of this render, whatever the board's routing has
 * committed so far (a child's layout effect runs before its board's). A card
 * of the board's own host, or any card off a routed board, uses the board's
 * own API.
 */
export function cardApi<Api extends object>(paseo: Api, card: { id: string; host?: TaskHost } | undefined): Api {
  const board = paseo as unknown as PaseoApi;
  const host = card?.host;
  if (!card || !host || host.local) return (routeOwners.get(board)?.base ?? board) as unknown as Api;
  // A host the board did not register (none so far): the routing's answer.
  return (hostApis.get(host) ?? ownerApi(board, card.id)) as unknown as Api;
}
