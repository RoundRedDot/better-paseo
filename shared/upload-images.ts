export interface UploadedImageRef {
  path: string;
  name: string;
  mime: string;
  size: number;
}

export interface UploadImage extends UploadedImageRef {
  start: number;
  end: number;
}

const formats: Record<string, string> = { png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp" };
const UPLOAD_PATH = /^\/[^\r\n]*?\/uploads\/upload_[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\/([^/\\\r\n]+?\.(png|jpe?g|gif|webp))$/i;

function validUploadImage(path: string, name: string, mime: string, size: number): UploadedImageRef | null {
  if (!Number.isInteger(size) || size < 0) return null;
  if (path.split("/").some(part => part === ".." || part === ".")) return null;
  const match = UPLOAD_PATH.exec(path);
  if (!match) return null;
  const [, base, ext] = match;
  if (base !== name || mime.toLowerCase() !== "image/" + formats[ext!.toLowerCase()]) return null;
  return { name, path, mime: mime.toLowerCase(), size };
}

// Paseo emits four lines. Bridges can prefix a label and flatten the fields.
export function uploadImages(text: string): UploadImage[] {
  if (!text.includes("Uploaded file:")) return [];
  const images: UploadImage[] = [];
  const record = /^[ \t]*(?:\[\u56fe\u7247[ \t]*\d+\]\s*)?Uploaded file:[ \t]*([^/\\\r\n]+?\.(png|jpe?g|gif|webp))\s+Path:[ \t]*(\/[^\r\n]*?\/uploads\/upload_[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\/\1)\s+MIME:[ \t]*(image\/(?:png|jpeg|gif|webp))\s+Size:[ \t]*(\d+) bytes[ \t]*$/gim;
  for (const match of text.matchAll(record)) {
    const [raw, name, , path, mime, size] = match;
    const valid = validUploadImage(path!, name!, mime!, Number(size));
    if (!valid) continue;
    images.push({ ...valid, start: match.index, end: match.index + raw.length });
  }
  return images;
}

/**
 * Extracts validated upload image references from structured `user_message.images`
 * entries emitted by Paseo 0.21+.
 */
export function attachedUploadImages(value: unknown): UploadedImageRef[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const images: UploadedImageRef[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.path !== "string" ||
      typeof record.fileName !== "string" ||
      typeof record.mimeType !== "string" ||
      typeof record.size !== "number"
    ) continue;
    const valid = validUploadImage(record.path, record.fileName, record.mimeType, record.size);
    if (!valid || seen.has(valid.path)) continue;
    seen.add(valid.path);
    images.push(valid);
  }
  return images;
}

