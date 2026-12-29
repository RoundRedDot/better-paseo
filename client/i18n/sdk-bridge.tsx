import { useEffect, useMemo } from "react";
import { defineTranslations, useTranslation } from "@getpaseo/plugin/client";
import { reportSdkLocale } from "./host-language";

// Same-window language changes do not fire a DOM storage event.
export function HostLocaleSdkBridge(): null {
  const probe = useMemo(() => defineTranslations({ resources: { en: { probe: "" } } }), []);
  const { locale } = useTranslation(probe);
  useEffect(() => reportSdkLocale(locale), [locale]);
  return null;
}
