import { createContext } from "react";
import type { PluginTimelineItemProps as SdkTimelineItemProps } from "@getpaseo/plugin/client";

import type { OpenBrowserBeside } from "../components/open-link";

/** Host-owned draft editing, supplied by the composer-enabled Paseo host. */
export interface ChatComposer {
  appendText(text: string): boolean;
}

/** Client-owned browser navigation exposed by Paseo 0.23+ desktop hosts. */
export interface TimelineHostNavigation {
  readonly openBrowser?: (input: {
    readonly url: string;
    readonly workspaceId: string;
    readonly serverId?: string;
  }) => void;
}

// The published 0.11.2 SDK predates these host props. Keep the capabilities optional
// until the SDK release includes them; older hosts omit them gracefully.
export type ComposerTimelineItemProps<Data = unknown> = SdkTimelineItemProps<Data> & {
  readonly workspaceId?: string;
  readonly navigation?: TimelineHostNavigation;
  composer?: ChatComposer;
  openBrowserBeside?: OpenBrowserBeside;
};

export const ChatComposerContext = createContext<ChatComposer | undefined>(undefined);

/**
 * True where no message box belongs, such as the Tasks details: menus there
 * leave out Quote and Add to chat even on web, where a composer could still
 * be found elsewhere on the page.
 */
export const NoComposerContext = createContext(false);

export function composerQuoteText(text: string): string {
  return text.endsWith("\n") ? text : text + "\n";
}
