import { openExternalUrl } from "@getpaseo/plugin/client";
import { Linking, Platform } from "react-native";

/**
 * Delegates `paseo:` links to the host for validation and in-app routing.
 *
 * For http(s) and mailto links, use the existing platform openers
 * (`app/src/utils/open-external-url.ts`):
 *
 * 1. On Electron the desktop bridge (`window.paseoDesktop.opener.openUrl`,
 *    read in `desktop/electron/host.ts:7`) hands the URL to the OS browser.
 *    Without it a link opens inside the app window, which has no chrome to
 *    navigate back from.
 * 2. On plain web, `window.open` with `noopener,noreferrer`.
 * 3. On native, `Linking.openURL`.
 *
 * The allowlist limits direct platform opens: a link in a model's reply is
 * untrusted input, and `javascript:` or `file:` must never reach a sink.
 */
const ALLOWED = new Set(["http:", "https:", "mailto:"]);

interface DesktopOpener {
  opener?: { openUrl?: (url: string) => unknown };
}

export type OpenBrowserBeside = (url: string) => boolean | void;

export function openLink(url: string, openBrowserBeside?: OpenBrowserBeside): void {
  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return;
  }

  if (protocol === "paseo:") {
    void openExternalUrl(url).catch((error) => {
      console.warn("Could not open Paseo link", error);
    });
    return;
  }

  if (!ALLOWED.has(protocol)) return;

  if (Platform.OS === "web") {
    if (openBrowserBeside && (protocol === "http:" || protocol === "https:")) {
      if (openBrowserBeside(url) !== false) return;
    }
    const bridge = (globalThis as { paseoDesktop?: DesktopOpener }).paseoDesktop;
    const openUrl = bridge?.opener?.openUrl;
    if (typeof openUrl === "function") {
      void openUrl(url);
      return;
    }
    globalThis.open?.(url, "_blank", "noopener,noreferrer");
    return;
  }

  void Linking.openURL(url).catch(() => {
    // No handler for the scheme on this device; nothing useful to show.
  });
}
