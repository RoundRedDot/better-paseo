/**
 * Whether a host name is a public DNS name: dotted, ending in a letter label,
 * no IP address, no single label, no suffix used only on a local network.
 * The plugin asks a public name for anything (a favicon, a page title, a
 * Google lookup); a name that fails this is never asked, from the client or
 * the daemon.
 */
const PUBLIC_HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;
const PRIVATE_SUFFIX = /\.(?:local|localhost|internal|intranet|lan|home|corp|test|invalid|example)$/;

export function publicHost(host: string): boolean {
  const name = host.toLowerCase();
  return PUBLIC_HOST.test(name) && !PRIVATE_SUFFIX.test(name);
}
