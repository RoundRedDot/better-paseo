import type { TaskCard, TaskHost } from "../model";
import type { cardStrings } from "./strings";

type CardStrings = ReturnType<typeof cardStrings>;

/** A hover tip's lines, the empty ones left out. */
export function hintLines(...parts: (string | null | false | undefined)[]): string {
  return parts.filter(Boolean).join("\n");
}

/** A host pill's tip: the host, offline when it is, and how it is connected. */
export function hostHint(host: TaskHost, strings: CardStrings): string {
  const { pair } = strings.hint;
  const connection = host.activeConnection;
  return hintLines(
    pair(strings.hint.host, host.online ? host.label : `${host.label} · ${strings.hostOffline}`),
    connection && pair(strings.hint.connection, strings.hint.connectionTypes[connection.type]),
    connection?.address && pair(strings.hint.address, connection.address),
  );
}

/** A branch pill's tip: the branch and its git state. */
export function branchHint(location: TaskCard["location"], strings: CardStrings): string {
  const git = location.git;
  return hintLines(
    strings.hint.pair(strings.hint.branch, location.branch ?? ""),
    git?.dirty && strings.details.dirty,
    git?.ahead ? strings.hint.ahead(git.ahead) : null,
    git?.behind ? strings.hint.behind(git.behind) : null,
  );
}
