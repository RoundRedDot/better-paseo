/** Fixed heights of the Codex cards, shared by the cards and the first-line position. */
export const WRITING_HEADER_HEIGHT = 40;
export const FILE_ICON_BOX = 40;
export const FILE_ROW_PADDING = 10;
export const FOLLOWUP_HEIGHT = 34;
export const THREAD_NOTE_HEIGHT = 28;

/** Where a file row's name line is centred: the name and meta lines sit in the middle of the icon's height. */
export function fileRowFirstLineCenter(bodyLineHeight: number): number {
  const name = bodyLineHeight - 2;
  const text = name + 1 + (bodyLineHeight - 6);
  const inner = Math.max(FILE_ICON_BOX, text);
  return FILE_ROW_PADDING + (inner - text) / 2 + name / 2;
}
