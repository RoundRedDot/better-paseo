import type { PluginHandlerContext } from "@getpaseo/plugin/server";

// These management RPCs can use the daemon's local files or CLI. The host
// checks daemon.manage, which does not itself grant workspace access.
export function requireTaskRead(context: PluginHandlerContext) {
  const account = (context as { account?: { permissions: readonly string[] } } | undefined)?.account;
  if (account && !account.permissions.includes("workspace.read")) throw new Error("This action requires workspace.read");
  return account;
}

export function requireTaskWrite(context: PluginHandlerContext) {
  const account = requireTaskRead(context);
  if (account && !account.permissions.includes("workspace.write")) {
    throw new Error("This action requires workspace.read and workspace.write");
  }
  return account;
}
