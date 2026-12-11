import React, { useContext, type ReactNode } from "react";
import { Platform, type TextStyle } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { isHtmlPath, revealPathRpc } from "../../../../shared/file-rpc";
import { copyOpenerFallback, fileOpenError } from "../../../i18n/file-open-error";
import { ProseSpan } from "../../../ui/prose-text";
import { resolveLocalLink } from "./local-path";
import { PathContext } from "../../../ui/path-text";
import { useCopy } from "../../../ui/use-copy";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import type { RenderContext } from "./context";
import { dashKey, ensureLinkHoverStyle, linkHoverProps, linkLabelProps } from "./link-hover";
import { useFilePreview } from "../../../details/file-preview";
import { fileLinkCardData } from "../../link-card-model";

/**
 * Desktop HTML links open in the daemon host’s default browser. Other text opens in the
 * details panel (`details/file-preview.tsx`), on a phone as well. Anything
 * else behaves as a path does everywhere else (plan §3.9): a pointer opens or
 * reveals the path on the host, and touch copies the displayed label, because
 * opening would show a window on the daemon's machine rather than the phone
 * in hand.
 */
export function LocalLink({
  path,
  label = path,
  context,
  children,
  spacing,
}: {
  path: string;
  label?: string;
  context: RenderContext;
  children: ReactNode;
  spacing?: TextStyle;
}) {
  const pathContext = useContext(PathContext);
  const capabilities = useInputCapabilities();
  const { copy } = useCopy();
  const absolutePath = resolveLocalLink(path, pathContext.cwd);
  // Another machine's path: nothing opens, previews or reveals it here; the link copies it.
  const foreign = pathContext.foreign === true;
  const reveal = foreign ? undefined : context.onRevealPath ?? pathContext.reveal;
  const preview = useFilePreview(context);
  const touchFirst = capabilities.touch && !capabilities.hover;
  const web = Platform.OS === "web";
  const openPath = useRpc(revealPathRpc);
  const toast = useToast();
  const browser = !foreign && web && capabilities.hover && isHtmlPath(absolutePath);
  if (web) ensureLinkHoverStyle(context.tokens.link);
  // `onPress` on a Text, as for a web link: a View mid sentence would break
  // the line box.
  return (
    <ProseSpan
      selectable
      accessibilityRole="link"
      accessibilityLabel={absolutePath}
      accessibilityHint={context.openFile ? "Opens in Paseo's file viewer" : browser ? "Opens in the default browser" : touchFirst ? "Copies the link text" : !reveal ? "Copies the path" : "Opens or reveals the path"}
      onPress={() => {
        const copyLabel = () => void copy(label, { feedback: "toast" });
        if (context.openFile?.(path)) return;
        if (browser) {
          void openPath({ path: absolutePath, cwd: pathContext.cwd ?? "", browser: true })
            .then((result) => {
              if (result.errorKind === "missing") return copyLabel();
              if (result.error && !copyOpenerFallback(result, pathContext.cwd ?? "", absolutePath, toast)) toast.error(fileOpenError(result));
            })
            .catch((error: unknown) => toast.error(String(error)));
          return;
        }
        // A text file opens in the details panel, on a phone as well.
        if (preview?.(absolutePath, copyLabel)) return;
        // Another machine's path: the path is what a press copies, as where nothing opens it.
        if (foreign) return void copy(absolutePath, { feedback: "toast", label: "Copy path" });
        if (touchFirst) return copyLabel();
        if (!reveal) void copy(absolutePath, { feedback: "toast", label: "Copy path" });
        else reveal(absolutePath, copyLabel);
      }}
      {...(web ? { dataSet: {
        ...linkHoverProps.dataSet,
        bcdash: dashKey(context.tokens.link),
        ...(context.links && !foreign && fileLinkCardData(absolutePath, pathContext.home, context.links.pane)),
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
