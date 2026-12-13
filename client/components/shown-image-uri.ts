import { useEffect, useState } from "react";
import { Platform } from "react-native";

/**
 * Chromium's longest URL (`url::kMaxURLChars`, 2 MiB). A longer `data:` URL
 * still draws, but the context menu's `srcURL` arrives empty, and Paseo's
 * desktop menu offers Copy Image only with a source URL. Images up to the
 * plugin's 3 MB preview cap reach about 4 MiB as base64.
 */
export const MAX_URL_CHARS = 2 * 1024 * 1024;

const BASE64_DATA_URI = /^data:([^;,]*)(?:;[^;,]*)*;base64,/i;

function decodeBlob(dataUri: string): Blob | null {
  const header = BASE64_DATA_URI.exec(dataUri);
  if (!header || typeof Blob !== "function") return null;
  let binary: string;
  try {
    binary = atob(dataUri.slice(header[0].length));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: header[1] || "application/octet-stream" });
}

/**
 * What an `<Image>` should load for `uri`. On web, a base64 data URI too long
 * for a URL is shown through a blob URL, so the browser's image menu (Copy
 * Image, Save Image As) has a source to act on. The URL lives while the
 * calling component shows that `uri` and is revoked after. Until it is made,
 * and wherever blob URLs are unavailable, `uri` itself is shown. Shorter URIs
 * and native platforms get `uri` back unchanged.
 */
export function useShownImageUri(uri: string | undefined): string | undefined {
  const [blob, setBlob] = useState<{ source: string; url: string } | null>(null);
  useEffect(() => {
    if (Platform.OS !== "web" || !uri || uri.length <= MAX_URL_CHARS || !uri.startsWith("data:")) return;
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
    const decoded = decodeBlob(uri);
    if (!decoded) return;
    const url = URL.createObjectURL(decoded);
    setBlob({ source: uri, url });
    return () => {
      URL.revokeObjectURL(url);
      // Forget it too: were `uri` shown again, the revoked URL must not come back before a new one is made.
      setBlob((current) => (current?.url === url ? null : current));
    };
  }, [uri]);
  return blob !== null && blob.source === uri ? blob.url : uri;
}
