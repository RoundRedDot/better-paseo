import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { isNetworkOrDevicePath } from "./network-path";

const MARKDOWN_EXTENSIONS = new Set(["md", "markdown", "mdx", "mdown", "mkd"]);

/**
 * Text files a link opens in the panel. Anything else (images, folders,
 * documents, archives, keys) keeps the path press: the editor or the system
 * app on the host, or a copy on touch. The client decides whether to ask; the
 * daemon refuses anything outside the list as well, as `file.image` does.
 */
const TEXT_EXTENSIONS = new Set([
  ...MARKDOWN_EXTENSIONS,
  "txt", "text", "log", "out", "csv", "tsv", "rst", "adoc", "org",
  "json", "jsonl", "ndjson", "json5", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "xml", "plist",
  "html", "htm", "css", "scss", "sass", "less", "svg",
  "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "vue", "svelte",
  "py", "rb", "go", "rs", "java", "kt", "kts", "swift", "m", "mm", "c", "h", "cc", "cpp", "hpp", "cs", "php", "lua", "dart", "scala",
  "sh", "bash", "zsh", "fish", "ps1", "sql", "graphql", "proto", "gradle", "cmake",
  "diff", "patch",
]);

/** Names with no extension that are text. */
const TEXT_NAMES = new Set(["readme", "license", "changelog", "makefile", "dockerfile", "gemfile", "procfile"]);

function nameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
}

function extensionOf(path: string): string | null {
  const name = nameOf(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : null;
}

/** Whether a link to this path opens in the details panel. */
export function previewsAsText(path: string): boolean {
  if (!path || isNetworkOrDevicePath(path) || /[\\/]$/.test(path)) return false;
  const extension = extensionOf(path);
  return extension === null ? TEXT_NAMES.has(nameOf(path).toLowerCase()) : TEXT_EXTENSIONS.has(extension);
}

export function isMarkdownPath(path: string): boolean {
  const extension = extensionOf(path);
  return extension !== null && MARKDOWN_EXTENSIONS.has(extension);
}

export function isPdfPath(path: string): boolean {
  if (!path || isNetworkOrDevicePath(path) || /[\\/]$/.test(path)) return false;
  return extensionOf(path) === "pdf";
}

export function isSvgPath(path: string): boolean {
  if (!path || isNetworkOrDevicePath(path) || /[\\/]$/.test(path)) return false;
  return extensionOf(path) === "svg";
}

export const TEXT_FILE_ERROR_KINDS = ["no_path", "not_local", "unsupported", "missing", "ambiguous", "not_file", "too_large", "binary", "read_failed"] as const;
export type TextFileErrorKind = (typeof TEXT_FILE_ERROR_KINDS)[number];

/**
 * Reads a text file so a link in a reply can open it in the details panel.
 *
 * The daemon resolves the path against the agent's directory (including a
 * unique suffix match inside the workspace). A file can open in Paseo's
 * workspace file panel when both the requested path and its symlink target
 * are in the chat's workspace.
 *
 * `text` is null whenever the file cannot be shown: missing, a folder, too
 * large, or not UTF-8 text. `errorKind` says which, `error` keeps the detail.
 */
export const textFileRpc = defineRpc({
  // The host accepts lower-case, dotted RPC names only.
  name: "file.text",
  input: z.object({
    cwd: z.string(),
    path: z.string(),
    workspaceDirectory: z.string().optional(),
    /** Skip reading body bytes when the resolved path lives inside `workspaceDirectory`. */
    skipContentInWorkspace: z.boolean().optional(),
  }),
  output: z.object({
    /** The absolute path read, when the path resolved. */
    path: z.string().nullable(),
    inWorkspace: z.boolean().optional(),
    text: z.string().nullable(),
    bytes: z.number().nullable(),
    error: z.string().nullable(),
    errorKind: z.enum(TEXT_FILE_ERROR_KINDS).optional(),
  }),
});

/**
 * Reads a PDF document so a link outside the workspace (or on hosts without
 * `useWorkspaceLayout`) can preview in the details panel via `DocumentFrame`.
 */
export const pdfFileRpc = defineRpc({
  name: "file.pdf",
  input: z.object({
    cwd: z.string(),
    path: z.string(),
    workspaceDirectory: z.string().optional(),
    /** Skip reading PDF bytes when the resolved path lives inside `workspaceDirectory`. */
    skipContentInWorkspace: z.boolean().optional(),
    /** Never read PDF body bytes (used on clients that can only open workspace PDFs via layout). */
    metadataOnly: z.boolean().optional(),
  }),
  output: z.object({
    path: z.string().nullable(),
    inWorkspace: z.boolean().optional(),
    base64: z.string().nullable(),
    bytes: z.number().nullable(),
    error: z.string().nullable(),
    errorKind: z.enum(TEXT_FILE_ERROR_KINDS).optional(),
  }),
});
