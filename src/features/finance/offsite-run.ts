import "server-only";
import { createHash } from "node:crypto";
import { presignUpload, r2Configured } from "@/lib/media/r2";
import { createAdminClient } from "@/lib/supabase/admin";
import { evidenceBucket, isStoredEvidence } from "./board/evidence";
import { receiptBucket } from "./expenses";
import { offsiteKey, offsiteStatus, pendingFiles, sameChecksum, typeFromPath, type OffsiteCopy, type OffsiteFile } from "./offsite";
import { readAll } from "./paging";

const maxPerRun = 25;
const reserveMs = 4000;

export type OffsiteResult = { table: "offsite"; error: string | null; copied: number; pending: number; failed: number };

async function loadFiles() {
  const supabase = createAdminClient();
  const [receipts, evidence, copies] = await Promise.all([
    readAll<{ storage_path: string; content_type: string; created_at: string }>((from, to) => supabase.from("expense_receipts").select("storage_path, content_type, created_at").order("created_at").order("id").range(from, to), { strict: true }),
    readAll<{ vehicle_id: string; tax_evidence_path: string | null; updated_at: string }>((from, to) => supabase.from("fin_vehicle_costs").select("vehicle_id, tax_evidence_path, updated_at").not("tax_evidence_path", "is", null).order("vehicle_id").range(from, to), { strict: true }),
    readAll<OffsiteCopy>((from, to) => supabase.from("fin_offsite_copies").select("bucket, path").order("bucket").order("path").range(from, to), { maxRows: 100000, strict: true }),
  ]);
  const files: OffsiteFile[] = [
    ...receipts.map((row): OffsiteFile => ({ bucket: receiptBucket, path: row.storage_path, contentType: row.content_type, since: row.created_at })),
    ...evidence.flatMap((row): OffsiteFile[] => (row.tax_evidence_path && isStoredEvidence(row.vehicle_id, row.tax_evidence_path) ? [{ bucket: evidenceBucket, path: row.tax_evidence_path, contentType: typeFromPath(row.tax_evidence_path), since: row.updated_at }] : [])),
  ];
  return { files, copies };
}

export async function loadOffsiteStatus() {
  const { files, copies } = await loadFiles();
  return offsiteStatus(files, copies, Date.now());
}

async function copyOne(file: OffsiteFile) {
  const supabase = createAdminClient();
  const { data: blob, error } = await supabase.storage.from(file.bucket).download(file.path);
  if (error || !blob) throw new Error(`download ${file.path}: ${error?.message ?? "empty"}`);
  const bytes = await blob.arrayBuffer();
  const md5 = createHash("md5").update(new Uint8Array(bytes)).digest("hex");
  const key = offsiteKey(file.bucket, file.path);
  const url = await presignUpload(key, file.contentType, 300);
  const response = await fetch(url, { method: "PUT", body: bytes, headers: { "Content-Type": file.contentType }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`upload ${file.path}: ${response.status}`);
  if (!sameChecksum(response.headers.get("etag"), md5)) throw new Error(`checksum ${file.path}`);
  const { error: saveError } = await supabase.from("fin_offsite_copies").insert({ bucket: file.bucket, path: file.path, r2_key: key, size_bytes: bytes.byteLength, md5 });
  if (saveError && saveError.code !== "23505") throw new Error(`record ${file.path}: ${saveError.message}`);
}

export async function copyOffsite(deadline: number): Promise<OffsiteResult[]> {
  const { files, copies } = await loadFiles();
  const pending = pendingFiles(files, copies);
  if (!pending.length) return [{ table: "offsite", error: null, copied: 0, pending: 0, failed: 0 }];
  if (!r2Configured()) return [{ table: "offsite", error: "r2_not_configured", copied: 0, pending: pending.length, failed: 0 }];
  let copied = 0;
  let failed = 0;
  let error: string | null = null;
  for (const file of pending.slice(0, maxPerRun)) {
    if (Date.now() > deadline - reserveMs) break;
    try {
      await copyOne(file);
      copied += 1;
    } catch (cause) {
      failed += 1;
      error ??= cause instanceof Error ? cause.message : String(cause);
    }
  }
  return [{ table: "offsite", error, copied, pending: pending.length - copied, failed }];
}
