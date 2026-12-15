import type { FileOpenApp } from "../../shared/file-open-apps";

// Simplified outlines for the same 24-unit grid as the file card's other actions.
const jetBrains = "M3 3h18v18H3z M6 17h6";

export const FILE_OPEN_ICONS: Record<FileOpenApp, readonly string[]> = {
  system: [
    "M10 21H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l5 5v2 M12 2v6h6",
    "M16 11h2l.6 1.7 1.6.9 1.7-.3 1 1.8-1.2 1.3v1.7l1.2 1.3-1 1.7-1.7-.3-1.6.9L18 23h-2l-.6-1.3-1.6-.9-1.7.3-1-1.7 1.2-1.3v-1.7l-1.2-1.3 1-1.8 1.7.3 1.6-.9Z",
    "M19 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  ],
  cursor: ["M12 2 21 7v10l-9 5-9-5V7Z M3 7h18l-9 15v-9L3 7 M12 13l9-6"],
  vscode: ["M16 2 22 5v14l-6 3-9-8-3 3-2-2 3-3-3-3 2-2 3 3Z M16 2v20 M16 8l-6 4 6 4"],
  windsurf: ["M9 9 6 11 2 9V5l4-2 4 2v2l4 2 3-1.5 4 2V14l-4 2-3-1.5-4 2V19l-4 2-4-2v-4l4-2 3 1.5 4-2v-1.6Z"],
  trae: ["M2 5h20v13H5v-3H2Z M8 10l1 1 1-1-1-1Z M14 10l1 1 1-1-1-1Z"],
  kiro: ["M4 14C4 6 7 3 12 3s8 4 8 10c0 5-3 8-6 8v-2q-6 5-6 0-5 3-4-2H2Z M12 9v2 M16 9v2"],
  antigravity: ["M2 20C7 18 6 3 12 3s5 15 10 17c-5 0-6-9-10-9S7 20 2 20Z"],
  qoder: ["M20 20c-4 0-5 3-9 1l-7-4C1 15 1 6 6 3q4-2 8 0l5 3c2 1 3 3 3 6v8Z M18 6C11 4 7 12 10 20 M15 6q2 5-5 10"],
  codebuddy: ["M4 19Q1 15 4 10L2 5l6 1 7-3 4 4q6 4 2 10l-9 5q-5 1-8-3Z M8 14l2 3 M15 10l2 3"],
  zed: ["M3 16V3h18L3 21h18V8 M7 12V7h5 M12 17h5v-5"],
  sublime: ["M4 7 20 2v5L4 12V7Zm0 10 16-5v5L4 22Z M4 12l8 2.5 M12 9.5l8 2.5"],
  vim: ["M3 5h8v3H9v7l7-7h-2V5h8v3h-2L9 21H6V8H3Z M3 11l-2 2 3 3 M12 3l1-1 1 1 M19 13l3 2-7 7-2-2"],
  nvim: ["M3 18V7l4-5 10 14V2l4 5v11l-4 4L7 8v14Z"],
  xcode: ["M3 18 15 6l3 3L6 21H3Z M12 4q6-4 10 4l-3 3-7-7Z"],
  idea: [jetBrains, "M7 7h4 M9 7v6 M7 13h4 M14 7h3v4q0 3-3 2"],
  webstorm: [jetBrains, "M5 7l1.5 6L9 9l2.5 4L13 7 M19 7h-3q-2 2 1 3t1 3h-3"],
  pycharm: [jetBrains, "M7 13V7h3a2 2 0 0 1 0 4H7 M18 7a3 3 0 1 0 0 6"],
  androidstudio: ["M15 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M10 8 4 22l7-7 M14 8l6 14-7-7 M3 11q9 9 18 0"],
};
