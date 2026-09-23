export const offsiteBuckets = ["expense-receipts", "finance-documents"] as const;

export type OffsiteBucket = (typeof offsiteBuckets)[number];

export type OffsiteFile = { bucket: OffsiteBucket; path: string; contentType: string; since: string };

export type OffsiteCopy = { bucket: string; path: string };

export const offsiteLateMs = 2 * 60 * 60 * 1000;

const contentTypes: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };

export const offsiteKey = (bucket: OffsiteBucket, path: string) => `finance/${bucket}/${path}`;

export const typeFromPath = (path: string) => contentTypes[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";

const fileId = (file: OffsiteCopy) => `${file.bucket}/${file.path}`;

export function pendingFiles(files: OffsiteFile[], copies: OffsiteCopy[]) {
  const done = new Set(copies.map(fileId));
  return files.filter((file) => !done.has(fileId(file))).sort((a, b) => a.since.localeCompare(b.since) || a.path.localeCompare(b.path));
}

export function sameChecksum(etag: string | null, md5: string) {
  return etag !== null && etag.replace(/"/g, "").trim().toLowerCase() === md5.toLowerCase();
}

export function offsiteStatus(files: OffsiteFile[], copies: OffsiteCopy[], now: number) {
  const pending = pendingFiles(files, copies);
  return { total: files.length, copied: files.length - pending.length, late: pending.filter((file) => now - Date.parse(file.since) >= offsiteLateMs).length };
}
