/**
 * Paseo 0.20's chat footer items (`addChatFooterItem`), typed here because the
 * plugin builds against the 0.16 SDK. The shapes copy
 * `packages/plugin/src/client/contracts.ts` at v0.20.3.
 *
 * The host mounts each item under the last timeline item of every chat it
 * shows, above its own turn status, with that chat's agent ID, while the
 * agent runs and while it is idle. The host's wrapper is the content column
 * (at most `contentMaxWidth` wide) without padding.
 */
import type { ComponentType } from "react";
import type { PluginHostProps } from "@getpaseo/plugin/client";

export interface ChatFooterItemProps extends PluginHostProps {
  agentId: string;
}

export interface ChatFooterItemContribution {
  id: string;
  Component: ComponentType<ChatFooterItemProps>;
}

export interface ChatFooterHost {
  addChatFooterItem(contribution: ChatFooterItemContribution): () => void;
}

/** The host's `addChatFooterItem`, when it has one (Paseo 0.20.3+). */
export function chatFooterHost(client: object): ChatFooterHost | null {
  const add = (client as Partial<ChatFooterHost>).addChatFooterItem;
  return typeof add === "function" ? { addChatFooterItem: add.bind(client) } : null;
}
