import React, { useContext, type ReactNode } from "react";
import { Platform } from "react-native";
import { ProseSpan } from "../../../ui/prose-text";
import { resolveLocalLink } from "./local-path";
import { PathContext } from "../../../ui/path-text";
import { useCopy } from "../../../ui/use-copy";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import type { RenderContext } from "./context";
import { ensureLinkHoverStyle, linkHoverProps, linkLabelProps } from "./link-hover";

/**
 * A link in the prose that points at a file. It behaves as a path does
 * everywhere else (plan §3.9): a pointer opens or reveals the path on the
 * host, and touch copies the absolute path, because opening would show
 * a window on the daemon's machine rather than the phone in hand.
 */
export function LocalLink({
  path,
  context,
  children,
}: {
  path: string;
  context: RenderContext;
  children: ReactNode;
}) {
  const pathContext = useContext(PathContext);
  const capabilities = useInputCapabilities();
  const { copy } = useCopy();
  const absolutePath = resolveLocalLink(path, pathContext.cwd);
  const reveal = context.onRevealPath ?? pathContext.reveal;
  const copies = (capabilities.touch && !capabilities.hover) || !reveal;
  const web = Platform.OS === "web";
  if (web) ensureLinkHoverStyle();
  // `onPress` on a Text, as for a web link: a View mid sentence would break
  // the line box.
  return (
    <ProseSpan
      selectable
      accessibilityRole="link"
      accessibilityLabel={absolutePath}
      accessibilityHint={copies ? "Copies the path" : "Opens or reveals the path"}
      onPress={() => (copies ? void copy(absolutePath, { feedback: "toast", label: "Copy path" }) : reveal(absolutePath))}
      {...(web ? linkHoverProps : null)}
      style={context.styles.link}
    >
      {labelled(children, web)}
    </ProseSpan>
  );
}

/** On web, a link's label in its own span, which carries the hover dashes (`link-hover.ts`). */
export function labelled(children: ReactNode, web: boolean): ReactNode {
  return web ? <ProseSpan key="label" {...linkLabelProps}>{children}</ProseSpan> : children;
}
