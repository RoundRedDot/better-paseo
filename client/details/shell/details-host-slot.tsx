/**
 * Rendered by every plugin timeline item; the one holding the agent's lease
 * draws the details shell. The panel's state lives in the details store, not
 * in the row, so a row scrolling out of the list hands the lease, and the
 * open panel with it, to the next eligible row (`DetailsShell` takes it over
 * without an entrance). On web, a retained row can lose its layout without
 * unmounting, so only laid-out rows can hold the lease.
 *
 * With block details off it only hosts panels explicitly opened independently.
 */
import React, { useMemo, useRef, useSyncExternalStore } from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";
import type { ExtendedThemeTokens } from "../../components/theme-tokens";
import { useEnhancerPreferences } from "../../preferences";
import { claimHostLease, useIndependentDetails } from "../details-store";
import { DetailsShell } from "./details-shell";

type Lease = ReturnType<typeof claimHostLease>;

export function DetailsHostSlot(props: { agentId: string; itemKey: string; tokens: ExtendedThemeTokens; compact: boolean }) {
  const { blockDetails } = useEnhancerPreferences();
  if (!blockDetails) return <IndependentSlot {...props} />;
  return <LeasedSlot {...props} />;
}

function IndependentSlot(props: { agentId: string; itemKey: string; tokens: ExtendedThemeTokens; compact: boolean }) {
  const independent = useIndependentDetails(props.agentId);
  return independent ? <LeasedSlot {...props} /> : null;
}

function LeasedSlot({ agentId, itemKey, tokens }: { agentId: string; itemKey: string; tokens: ExtendedThemeTokens; compact: boolean }) {
  const web = Platform.OS === "web";
  const eligible = useRef(!web);
  const probe = useRef<View>(null);
  const store = useMemo(() => {
    let lease: Lease | null = null;
    return {
      subscribe(listener: () => void) {
        const visible = web ? () => probe.current !== null && probe.current.getBoundingClientRect().width > 0 : undefined;
        const claimed = claimHostLease(agentId, itemKey, eligible.current, visible);
        lease = claimed;
        const unsubscribe = claimed.subscribe(listener);
        return () => {
          unsubscribe();
          claimed.release();
          if (lease === claimed) lease = null;
        };
      },
      read: () => lease?.held() ?? false,
      onLayout(event: LayoutChangeEvent) {
        eligible.current = event.nativeEvent.layout.width > 0;
        lease?.setEligible(eligible.current);
      },
    };
  }, [agentId, itemKey]);
  // Only a change of lease holder needs React to redraw a slot.
  const held = useSyncExternalStore(store.subscribe, store.read, store.read);
  return <>
    {web ? <View ref={probe} pointerEvents="none" style={{ width: "100%", height: 0 }} onLayout={store.onLayout} /> : null}
    {held ? <DetailsShell agentId={agentId} tokens={tokens} /> : null}
  </>;
}
