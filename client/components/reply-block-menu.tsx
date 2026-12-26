import React from "react";
import type { Token } from "../vendor/marked";
import type { DirectiveMode } from "./markdown/lex";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { hasSelectionComposer, insertIntoComposer, type SelectionMenuTarget } from "./selection-actions";
import { blockSelectionText } from "./markdown/render/block-selection";
import { lexBlock } from "./markdown/lex";
import { tokensSpanClosedBracketMath } from "./markdown/math";
import { selectionViewLoading, selectionViewRetryable } from "../translation/selection";
import type { InlineTranslationState } from "../translation/inline";
import { SHOW_ORIGINAL_ICON, TRANSLATE_ICON } from "../translation/ui";
import { MENU, type MenuItem, type MenuSection } from "../ui/menu/cascade-menu";
import { PointMenu } from "../ui/menu/point-menu";
import { TasksTypography } from "../tasks/typography";
import { useCopy } from "../ui/use-copy";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginIcon } from "@getpaseo/plugin/client";
import { useEnhancerPreferences } from "../preferences";
import { toolbarLabel } from "../i18n/toolbar-strings";
import type { SettingsLanguagePreference } from "../i18n/settings-strings";

export interface ReplyBlockMenuActions {
  copy(text: string): void;
  /** Writes the text into the chat's composer as it is; false when there is none on screen. */
  quote(snippet: string): boolean;
  /** The composer took nothing: the text went to the clipboard instead. */
  quoteFallback(text: string): void;
  quoted(): void;
  /** An image block's Quote put nothing in the composer. */
  quoteImagesFailed(): void;
}

/** The block's text as read: what Copy and Quote put out, without formatting marks, link targets or fences. */
export function replyBlockCopy(markdown: string, directives: boolean | DirectiveMode): { text: string } {
  const tokens = lexBlock(markdown, false, directives);
  if (tokensSpanClosedBracketMath(tokens)) return { text: markdown.trimEnd() };
  const blocks: Token[] = tokens.filter((token) => token.type !== "space" && token.type !== "def");
  return { text: blockSelectionText(blocks) };
}

const COPY_KEY = "C";
const QUOTE_KEY = "Q";
const TRANSLATE_KEY = "T";

/**
 * The sections of a reply block's right-click menu: Copy and Quote, then
 * Translate. Over a selection they act on the selection, as the selection
 * bar does; elsewhere on the whole block, and Translate is the block's own
 * translate button, sharing its state. Empty when there is nothing to act on.
 * Each row has a menu key (web): C, Q and T, the last for whichever of
 * Translate, Show original or Retry the row shows.
 */
export function replyBlockMenu(input: {
  language: SettingsLanguagePreference;
  canQuote: boolean;
  /** The live selection under the click, if any. */
  selection: SelectionMenuTarget | null;
  /** Plain visible text for non-Markdown blocks; overrides `markdown` when set. */
  plainText?: string;
  /** The Markdown the block shows, original or translated. */
  markdown: string;
  directives: boolean | DirectiveMode;
  /**
   * An image block's Quote: attaches its images to the composer instead of
   * writing its text, whose only words are the images' labels. Resolves
   * whether the composer took them.
   */
  quoteImages?: () => Promise<boolean>;
  translation: InlineTranslationState | null;
  /** The menu's icon colour, for the translate marks. */
  iconColor: string;
  actions: ReplyBlockMenuActions;
}): MenuSection[] {
  const label = (text: string) => toolbarLabel(text, input.language);
  const mark = (icon: PluginIcon) => <Icon icon={icon} size={MENU.icon} color={input.iconColor} />;
  const { selection, actions } = input;
  const sections = (copy: MenuItem[], translate: MenuItem[]): MenuSection[] =>
    [{ key: "copy", items: copy }, { key: "translate", items: translate }].filter((section) => section.items.length > 0);
  if (selection) {
    const quote = input.canQuote && selection.quote;
    return sections([
      { key: "block-menu-copy", icon: "Copy", label: label("Copy selected"), shortcut: COPY_KEY, onSelect: () => actions.copy(selection.text) },
      ...(quote ? [{ key: "block-menu-quote", icon: "TextQuote", label: label("Quote selected"), shortcut: QUOTE_KEY, onSelect: () => {
        if (quote()) actions.quoted(); else actions.quoteFallback(selection.text);
      } }] : []),
    ], selection.translate ? [{ key: "block-menu-translate", leading: mark(TRANSLATE_ICON), label: label("Translate selected"), shortcut: TRANSLATE_KEY, onSelect: selection.translate }] : []);
  }
  const copy = input.plainText !== undefined ? { text: input.plainText } : replyBlockCopy(input.markdown, input.directives);
  if (!copy.text.trim()) return [];
  const state = input.translation;
  const translate: MenuItem[] = [];
  if (state) {
    const shown = state.active && state.view?.status === "done";
    const loading = state.active && selectionViewLoading(state.view);
    const retry = state.active && !!state.view && !shown && selectionViewRetryable(state.view);
    translate.push(shown ? { key: "block-menu-translate", leading: mark(SHOW_ORIGINAL_ICON), label: label("Show original"), shortcut: TRANSLATE_KEY, onSelect: state.toggle }
      : loading ? { key: "block-menu-translate", leading: mark(TRANSLATE_ICON), label: label("Translating..."), shortcut: TRANSLATE_KEY, disabled: true }
        : retry ? { key: "block-menu-translate", icon: "RotateCw", label: label("Retry"), shortcut: TRANSLATE_KEY, onSelect: state.toggle }
          : { key: "block-menu-translate", leading: mark(TRANSLATE_ICON), label: label("Translate"), shortcut: TRANSLATE_KEY, onSelect: state.toggle });
  }
  return sections([
    { key: "block-menu-copy", icon: "Copy", label: label("Copy"), shortcut: COPY_KEY, onSelect: () => actions.copy(copy.text) },
    ...(input.canQuote ? [{ key: "block-menu-quote", icon: "TextQuote", label: label("Quote"), shortcut: QUOTE_KEY, onSelect: () => {
      const images = input.quoteImages;
      if (images) {
        void images().then((taken) => { if (taken) actions.quoted(); else actions.quoteImagesFailed(); }, actions.quoteImagesFailed);
        return;
      }
      if (actions.quote(copy.text)) actions.quoted(); else actions.quoteFallback(copy.text);
    } }] : []),
  ], translate);
}

/**
 * Web: a reply block's right-click menu, the plugin's one menu
 * (`ui/menu/point-menu.tsx`) at the pointer. Mounted only while open.
 */
export function ReplyBlockMenu(props: {
  point: { x: number; y: number };
  selection: SelectionMenuTarget | null;
  /** Plain visible text for non-Markdown blocks; overrides `markdown` when set. */
  plainText?: string;
  markdown: string;
  directives: boolean | DirectiveMode;
  quoteImages?: () => Promise<boolean>;
  translation: InlineTranslationState | null;
  /** Where Quote looks for the chat's composer. */
  element: Element | null;
  tokens: ExtendedThemeTokens;
  onClose(): void;
}) {
  const { copy } = useCopy();
  const toast = useToast();
  const { language } = useEnhancerPreferences();
  const theme = props.tokens.hostTheme;
  const sections = replyBlockMenu({
    canQuote: hasSelectionComposer(props.element),
    language, selection: props.selection, plainText: props.plainText, markdown: props.markdown, directives: props.directives, quoteImages: props.quoteImages, translation: props.translation,
    iconColor: theme.colors.foregroundMuted,
    actions: {
      copy: (text) => { void copy(text, { feedback: "toast", label: "Copy" }); },
      quote: (snippet) => insertIntoComposer(snippet, props.element, false),
      quoteFallback: (text) => { void copy(text, { feedback: "toast", label: "Copy" }); },
      quoted: () => toast.show(toolbarLabel("Quoted in the message box", language)),
      quoteImagesFailed: () => toast.error(toolbarLabel("Couldn't add the image to the message box", language)),
    },
  });
  return <TasksTypography theme={theme}>
    <PointMenu point={props.point} sections={sections} theme={theme} width={REPLY_BLOCK_MENU_WIDTH}
      closeLabel={toolbarLabel("Close menu", language)} testID="reply-block-menu" onClose={props.onClose} />
  </TasksTypography>;
}

const REPLY_BLOCK_MENU_WIDTH = 240;
