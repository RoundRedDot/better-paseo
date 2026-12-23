import React, { useContext, type ReactNode } from "react";
import { Platform, type TextStyle } from "react-native";
import { useToast } from "@getpaseo/plugin/client/ui";
import { isHtmlPath } from "../../../../shared/file-rpc";
import { useRevealPath } from "../../../use-reveal-path";
import { copyOpenerFallback, fileOpenError } from "../../../i18n/file-open-error";
import { ProseSpan } from "../../../ui/prose-text";
import { resolveLocalLink } from "./local-path";
import { PathContext } from "../../../ui/path-text";
import { useCopy } from "../../../ui/use-copy";
import { useInputCapabilities } from "../../../ui/use-input-capabilities";
import type { RenderContext } from "./context";
import { dashKey, ensureLinkHoverStyle, linkHoverProps, linkLabelProps } from "./link-hover";
import { useFilePreview } from "../../../details/file-preview";
import { hostHtmlFrame } from "../../../details/host-frames";
import { fileLinkCardData } from "../../link-card-model";

/**
 * Local links open inside Paseo when previewable (workspace files in Paseo's
 * beside pane, other text/HTML/SVG/PDF files in the details panel, on a phone
 * as well). Desktop HTML links fall back to the daemon host's default browser
 * only when in-app preview is unavailable. Anything else behaves as a path does
 * everywhere else (plan §3.9): a pointer opens or reveals the path on the host,
 * and touch copies the displayed label.
 */
export function LocalLink({
  path,
  anchor,
  label = path,
  context,
  children,
  spacing,
  markdownLink,
}: {
  path: string;
  anchor?: string;
  label?: string;
  context: RenderContext;
  children: ReactNode;
  spacing?: TextStyle;
  markdownLink?: boolean;
}) {
  const pathContext = useContext(PathContext);
  const capabilities = useInputCapabilities();
  const { copy } = useCopy();
  const absolutePath = resolveLocalLink(path, pathContext.cwd);
  // Another machine's path: nothing opens, previews or reveals it here; the link copies it.
  const foreign = pathContext.foreign === true;
  const reveal = foreign ? undefined : context.onRevealPath ?? pathContext.reveal;
  const preview = useFilePreview(context, absolutePath);
  const touchFirst = capabilities.touch && !capabilities.hover;
  const web = Platform.OS === "web";
  const toast = useToast();
  const { reveal: openPath } = useRevealPath(toast);
  const html = isHtmlPath(absolutePath);
  const htmlLink = !foreign && web && capabilities.hover && html;
  // On older Paseo hosts without HtmlFrame, desktop HTML links keep opening in the default browser.
  const preferBrowser = htmlLink && hostHtmlFrame() === null;
  if (web) ensureLinkHoverStyle(context.tokens.link);
  // `onPress` on a Text, as for a web link: a View mid sentence would break
  // the line box.
  return (
    <ProseSpan
      selectable
      accessibilityRole="link"
      accessibilityLabel={absolutePath}
      accessibilityHint={!preferBrowser && preview ? "Opens in Paseo" : htmlLink ? "Opens in the default browser" : touchFirst ? "Copies the link text" : !reveal ? "Copies the path" : "Opens or reveals the path"}
      onPress={() => {
        const copyLabel = () => void copy(label, { feedback: "toast" });
        const openInBrowser = () => {
          void openPath({ path: absolutePath, cwd: pathContext.cwd ?? "", browser: true })
            .then((result) => {
              if (result.errorKind === "missing") return copyLabel();
              if (result.error && !copyOpenerFallback(result, pathContext.cwd ?? "", absolutePath, toast)) toast.error(fileOpenError(result));
            })
            .catch((error: unknown) => toast.error(String(error)));
        };
        // Text, HTML, SVG, and PDF files open in Paseo; large/unreadable desktop HTML falls back to the default browser.
        if (!preferBrowser && preview?.(absolutePath, copyLabel, htmlLink ? openInBrowser : undefined, { anchor })) return;
        if (htmlLink) {
          openInBrowser();
          return;
        }
        // Another machine's path: the path is what a press copies, as where nothing opens it.
        if (foreign) return void copy(absolutePath, { feedback: "toast", label: "Copy path" });
        if (anchor && pathContext.openSection) return pathContext.openSection(absolutePath, anchor);
        if (touchFirst) return copyLabel();
        if (!reveal) void copy(absolutePath, { feedback: "toast", label: "Copy path" });
        else reveal(absolutePath, copyLabel);
      }}
      {...(web ? { dataSet: {
        ...linkHoverProps.dataSet,
        ...(markdownLink && { bclinkarrow: "" }),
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
