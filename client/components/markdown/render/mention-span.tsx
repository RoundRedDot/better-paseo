import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Image, Modal, Platform, Pressable, View, type TextStyle, type StyleProp } from "react-native";
import { mentionAvatarRpc } from "../../../../shared/mention-avatar";
import { useHostRpc, useRpc } from "../../../debug/use-rpc";
import { PathContext } from "../../../ui/path-context";
import { ProseSpan } from "../../../ui/prose-text";
import { unselectable } from "../../selection";
import { bindDetailsEscape, bindPreviewPointer, bindTouchDismiss, openToolbarDetailsLayer } from "../../../web";
import type { ExtendedThemeTokens } from "../../theme-tokens";
import { ToolbarDetailsFrame } from "../../../ui/toolbar-button";
import { MentionCard, mentionAvatarSize, mentionInset } from "./mention-card";

// A Modal under native Text is measured as an inline attachment.
const MentionModalContext = createContext<React.Dispatch<ReactNode> | null>(null);

export function MentionModalHost({ children }: { children: ReactNode }) {
  const [modal, setModal] = useState<ReactNode>(null);
  return (
    <MentionModalContext.Provider value={setModal}>
      {children}
      {modal}
    </MentionModalContext.Provider>
  );
}

function NativeMentionModal({ children, close }: { children: ReactNode; close(): void }) {
  const setModal = useContext(MentionModalContext);
  useLayoutEffect(() => {
    if (!setModal) throw new Error("NativeMentionModal requires MentionModalHost");
    setModal(
      <Modal visible transparent animationType="fade" onRequestClose={close}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.16)" }}>
          <Pressable accessibilityRole="button" onPress={close} style={{ position: "absolute", inset: 0 }} />
          <View accessibilityViewIsModal style={{ width: 190, maxWidth: "92%" }}>{children}</View>
        </View>
      </Modal>
    );
    return () => setModal(null);
  }, [children, close, setModal]);
  return null;
}

type MentionProps = {
  tokens: ExtendedThemeTokens;
  openId: string;
  style: StyleProp<TextStyle>;
  nameColor: TextStyle["color"];
  name: ReactNode;
  children: ReactNode;
};

export function MentionSpan(props: MentionProps) {
  const { foreign, remoteHostId } = useContext(PathContext);
  const remote = useHostRpc(mentionAvatarRpc);
  const local = useRpc(mentionAvatarRpc);
  const lookup = useCallback(() => {
    if (!foreign) return local({ openId: props.openId });
    return remoteHostId && remote ? remote(remoteHostId, { openId: props.openId }) : Promise.resolve(null);
  }, [foreign, remoteHostId, remote, local, props.openId]);

  // A host switch must also discard the open card and its pending hover timer.
  return <SenderMention key={JSON.stringify([foreign, remoteHostId, props.openId])}
    {...props} hostId={foreign ? remoteHostId : undefined} lookup={lookup} />;
}

function SenderMention({ tokens, openId, style, nameColor, name, children, hostId, lookup }: MentionProps & {
  hostId?: string;
  lookup(): Promise<string | null>;
}) {
  const store = useMemo(() => {
    let uri: string | null = null;
    let notify: (() => void) | undefined;
    return {
      read: () => uri,
      subscribe(listener: () => void) {
        notify = listener;
        void lookup().then((value) => {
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
  }, [lookup]);
  const uri = useSyncExternalStore(store.subscribe, store.read, store.read);
  const web = Platform.OS === "web";
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement>(null);
  const panel = useRef<View>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const [side, setSide] = useState<"above" | "below">("above");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = useCallback(() => clearTimeout(timer.current), []);
  const close = useCallback(() => {
    cancel();
    setOpen(false);
  }, [cancel]);
  const leave = useCallback(() => {
    cancel();
    timer.current = setTimeout(close, 200);
  }, [cancel, close]);
  useLayoutEffect(() => {
    if (!web || !uri) return;
    const node = anchor.current;
    const track = (event: MouseEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
    };
    const useAnchor = () => { pointer.current = null; };
    node?.addEventListener("keydown", useAnchor);
    node?.addEventListener("mouseenter", track);
    node?.addEventListener("mousemove", track);
    node?.addEventListener("pointerdown", track);
    const release = bindPreviewPointer(node, () => {
      cancel();
      timer.current = setTimeout(() => {
        if (!anchor.current?.ownerDocument.getSelection()?.toString()) setOpen(true);
      }, 300);
    }, leave);
    return () => {
      node?.removeEventListener("keydown", useAnchor);
      node?.removeEventListener("mouseenter", track);
      node?.removeEventListener("mousemove", track);
      node?.removeEventListener("pointerdown", track);
      cancel();
      release();
    };
  }, [web, uri, cancel, leave]);
  useLayoutEffect(() => {
    if (!web || !open || !uri) return;
    const node = anchor.current;
    if (!node) return;
    // Snapshot the last position before opening so the link stays still on approach.
    const rect = node.getBoundingClientRect();
    const point = pointer.current ?? { x: rect.left + rect.width / 2, y: rect.top };
    const layer = openToolbarDetailsLayer(panel.current, node, "above", undefined, setSide, {
      ...point, offsetX: mentionInset + mentionAvatarSize / 2, gap: 12,
    });
    const hover = bindPreviewPointer(panel.current, cancel, leave);
    const dismiss = bindTouchDismiss(panel.current, close, {
      keep: (event) => anchor.current?.contains(event.target as Node) ?? false,
    });
    const escape = bindDetailsEscape(panel.current, close);
    return () => { layer(); hover(); dismiss(); escape(); };
  }, [web, open, uri, cancel, leave, close]);

  if (!uri) return <ProseSpan selectable style={style}>{children}</ProseSpan>;
  const card = open ? (
    <ToolbarDetailsFrame tokens={tokens} side={side}>
      <MentionCard hostId={hostId} openId={openId} name={name} uri={uri} tokens={tokens} close={close} />
    </ToolbarDetailsFrame>
  ) : null;
  return (
    <>
      <ProseSpan selectable {...(web ? { ref: anchor } : {})} accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          cancel();
          if (!anchor.current?.ownerDocument.getSelection()?.toString()) setOpen(!open);
        }}
        style={[style, { color: nameColor, backgroundColor: "transparent", borderRadius: 0 }]}>
        <Image accessible={false} source={{ uri }} onError={store.failed}
          style={{ width: 16, height: 16, borderRadius: 8, marginRight: 3, ...(web ? { verticalAlign: "middle", top: -1.5 } : {}) }} />{name}
      </ProseSpan>
      {card && (web ? (
        <View ref={panel} style={{ position: "absolute", ...unselectable }}>
          <View style={{ minWidth: 154, maxWidth: 248 }}>{card}</View>
        </View>
      ) : (
        <NativeMentionModal close={close}>{card}</NativeMentionModal>
      ))}
    </>
  );
}
