import { useEffect } from "react";
import * as pluginClient from "@getpaseo/plugin/client";
import { reportSdkLocale } from "./host-language";

let cachedProbe: ReturnType<typeof pluginClient.defineTranslations> | null | undefined = undefined;

function getSdkLocaleProbe() {
  if (cachedProbe !== undefined) return cachedProbe;
  try {
    const define = pluginClient.defineTranslations;
    cachedProbe = typeof define === "function"
      ? define({
          resources: {
            en: { probe: "" },
          },
        })
      : null;
  } catch {
    cachedProbe = null;
  }
  return cachedProbe;
}

/**
 * Mounts inside Paseo's plugin React context so `useTranslation` subscribes
 * to the host's `languageChanged` event (including same-window desktop changes
 * that fire no DOM `storage` event) and forwards `locale` to `host-language.ts`.
 * Safely degrades when running under partial test mocks or older hosts.
 */
export function HostLocaleSdkBridge(): null {
  let locale: string | null = null;
  const probe = getSdkLocaleProbe();
  if (probe) {
    try {
      const hook = pluginClient.useTranslation;
      if (typeof hook === "function") locale = hook(probe).locale;
    } catch {
      locale = null;
    }
  }
  useEffect(() => {
    if (locale) reportSdkLocale(locale);
  }, [locale]);
  return null;
}
