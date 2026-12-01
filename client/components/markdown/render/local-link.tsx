import React, { useContext, type ReactNode } from "react";
import { Platform, type TextStyle } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { isHtmlPath, revealPathRpc } from "../../../../shared/file-rpc";
import { fileOpenError } from "../../../i18n/file-open-error";
import { ProseSpan } from "../../../ui/prose-text";
import { resolveLocalLink } from "./local-path";
import { PathContext } from "../../../ui/path-text";
import { useCopy } from "../../../ui/use-copy";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import type { RenderContext } from "./context";
import { dashKey, ensureLinkHoverStyle, linkHoverProps, linkLabelProps } from "./link-hover";
import { useFilePreview } from "../../../details/file-preview";
import { LINK_HREF_ATTRIBUTE, LINK_PANE_ATTRIBUTE } from "../../link-card";
import { fileLinkCardTarget } from "../../link-card-model";

/**
 * Desktop HTML links open in the daemon host’s default browser. Other text opens in the
 * details panel (`details/file-preview.tsx`), on a phone as well. Anything
 * else behaves as a path does everywhere else (plan §3.9): a pointer opens or
 * reveals the path on the host, and touch copies the absolute path, because
 * opening would show a window on the daemon's machine rather than the phone
 * in hand.
 */
export function LocalLink({
  path,
  context,
  children,
  spacing,
}: {
  path: string;
  context: RenderContext;
  children: ReactNode;
  spacing?: TextStyle;
}) {
  const pathContext = useContext(PathContext);
  const capabilities = useInputCapabilities();
  const { copy } = useCopy();
  // A remote task's files live on its own daemon: no reveal, no browser, no preview here.
  const localFiles = context.localFiles !== false;
  const absolutePath = resolveLocalLink(path, pathContext.cwd);
  const reveal = localFiles ? (context.onRevealPath ?? pathContext.reveal) : undefined;
  const previewFile = useFilePreview(context);
  const preview = localFiles ? previewFile : null;
  const copies = (capabilities.touch && !capabilities.hover) || !reveal;
  const web = Platform.OS === "web";
  const openPath = useRpc(revealPathRpc);
  const toast = useToast();
  const browser = localFiles && web && capabilities.hover && isHtmlPath(absolutePath);
  const target = localFiles && web && context.links ? fileLinkCardTarget(absolutePath, pathContext.home) : null;
  if (web) ensureLinkHoverStyle(context.tokens.link);
  // `onPress` on a Text, as for a web link: a View mid sentence would break
  // the line box.
  return (
    <ProseSpan
      selectable
      accessibilityRole="link"
      accessibilityLabel={absolutePath}
      accessibilityHint={browser ? "Opens in the default browser" : copies ? "Copies the path" : "Opens or reveals the path"}
      onPress={() => {
        if (browser) {
          void openPath({ path: absolutePath, cwd: pathContext.cwd ?? "", browser: true })
            .then((result) => { if (result.error) toast.error(fileOpenError(result)); })
            .catch((error: unknown) => toast.error(String(error)));
          return;
        }
        // A text file opens in the details panel, on a phone as well.
        if (preview?.(absolutePath)) return;
        if (copies) void copy(absolutePath, { feedback: "toast", label: "Copy path" });
        else reveal(absolutePath);
      }}
      {...(web ? { dataSet: {
        ...linkHoverProps.dataSet,
        bcdash: dashKey(context.tokens.link),
        ...(target && context.links ? {
          bcfilehome: pathContext.home,
          [LINK_HREF_ATTRIBUTE.slice("data-".length)]: target,
          [LINK_PANE_ATTRIBUTE.slice("data-".length)]: context.links.pane,
        } : null),
      } } : null)}
      style={spacing ? [context.styles.link, spacing] : context.styles.link}
    >
      {labelled(children, web)}
    </ProseSpan>
  );
}

/** On web, a link's label in its own span, which carries the hover dashes (`link-hover.ts`). */
export function labelled(children: ReactNode, web: boolean): ReactNode {
  return web ? <ProseSpan key="label" {...linkLabelProps}>{children}</ProseSpan> : children;
}
