import React, { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Image, Platform, type TextStyle, type StyleProp } from "react-native";
import { mentionAvatarRpc } from "../../../../shared/mention-avatar";
import { useRpc } from "../../../debug/use-rpc";
import { ProseSpan } from "../../../ui/prose-text";

export function MentionSpan({ openId, style, name, children }: {
  openId: string;
  style: StyleProp<TextStyle>;
  name: ReactNode;
  children: ReactNode;
}) {
  const lookup = useRpc(mentionAvatarRpc);
  const store = useMemo(() => {
    let uri: string | null = null;
    let notify: (() => void) | undefined;
    return {
      read: () => uri,
      subscribe(listener: () => void) {
        notify = listener;
        void lookup({ openId }).then((value) => {
          if (notify !== listener) return;
          uri = value;
          listener();
        }).catch(() => console.warn("Mention avatar lookup failed"));
        return () => { notify = undefined; };
      },
      failed() {
        uri = null;
        notify?.();
      },
    };
  }, [lookup, openId]);
  const uri = useSyncExternalStore(store.subscribe, store.read, store.read);
  const plainWebStyle = uri && Platform.OS === "web";
  return (
    <ProseSpan selectable style={plainWebStyle ? [style, { backgroundColor: "transparent", borderRadius: 0 }] : style}>
      {uri ? <><Image accessible={false} source={{ uri }} onError={store.failed}
        style={{ width: 16, height: 16, borderRadius: 8, marginRight: 3, ...(Platform.OS === "web" ? { verticalAlign: "middle" } : {}) }} />{name}</> : children}
    </ProseSpan>
  );
}
