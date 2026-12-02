/**
 * A surface that owns its single-letter keys while focus is inside it (the
 * Tasks board): other listeners, such as an open details panel in another
 * pane, leave those keys to it. Set as `dataSet` (`data-bckeyowner`).
 */
export const KEY_OWNER_DATA = "bckeyowner";
export const KEY_OWNER = `[data-${KEY_OWNER_DATA}]`;
