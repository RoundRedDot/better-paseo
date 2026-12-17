export interface UploadImage {
  path: string;
  name: string;
  mime: string;
  size: number;
  start: number;
  end: number;
}

const formats: Record<string, string> = { png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp" };

// Paseo emits four lines. Bridges can prefix a label and flatten the fields.
export function uploadImages(text: string): UploadImage[] {
  if (!text.includes("Uploaded file:")) return [];
  const images: UploadImage[] = [];
  const record = /^[ \t]*(?:\[\u56fe\u7247[ \t]*\d+\]\s*)?Uploaded file:[ \t]*([^/\\\r\n]+?\.(png|jpe?g|gif|webp))\s+Path:[ \t]*(\/[^\r\n]*?\/uploads\/upload_[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\/\1)\s+MIME:[ \t]*(image\/(?:png|jpeg|gif|webp))\s+Size:[ \t]*(\d+) bytes[ \t]*$/gim;
  for (const match of text.matchAll(record)) {
    const [raw, name, ext, path, mime, size] = match;
    if (mime !== "image/" + formats[ext!.toLowerCase()] || path!.split("/").some(part => part === ".." || part === ".")) continue;
    images.push({ name: name!, path: path!, mime, size: Number(size), start: match.index, end: match.index + raw.length });
  }
  return images;
}
