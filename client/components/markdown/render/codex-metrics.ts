/** Fixed heights of the Codex cards, shared by the cards and the first-line position. */
export const WRITING_HEADER_HEIGHT = 40;
export const FILE_ICON_BOX = 32;
export const FILE_ROW_PADDING = 10;
export const FOLLOWUP_HEIGHT = 34;
export const THREAD_NOTE_HEIGHT = 28;
/** The browser-complete card's tile, padding and type steps. */
export const BROWSER_ICON_BOX = 28;
export const BROWSER_CARD_PADDING = 10;
export const BROWSER_LABEL_SIZE_DROP = 2;
export const BROWSER_LABEL_LINE_DROP = 4;
export const BROWSER_TITLE_LINE_DROP = 2;

export function fileRowFirstLineCenter(bodyLineHeight: number): number {
  return FILE_ROW_PADDING + (bodyLineHeight - 2) / 2;
}
