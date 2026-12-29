import type { PluginHandlerContext } from "@getpaseo/plugin/server";

// These management RPCs can use the daemon's local files or CLI. The host
// checks daemon.manage, which does not itself grant workspace writes.
export function requireTaskWrite(context: PluginHandlerContext) {
  const account = (context as { account?: { permissions: readonly string[] } } | undefined)?.account;
  if (account && (!account.permissions.includes("workspace.read") || !account.permissions.includes("workspace.write"))) {
    throw new Error("This action requires workspace.read and workspace.write");
  }
  return account;
}
