import { describe, expect, it } from "vitest";
import { offsiteKey, offsiteStatus, pendingFiles, sameChecksum, typeFromPath, type OffsiteFile } from "./offsite";

const files: OffsiteFile[] = [
  { bucket: "expense-receipts", path: "e2/b.pdf", contentType: "application/pdf", since: "2026-11-23T10:00:00.000Z" },
  { bucket: "expense-receipts", path: "e1/a.jpg", contentType: "image/jpeg", since: "2026-11-23T09:00:00.000Z" },
  { bucket: "finance-documents", path: "vehicles/v1/c.pdf", contentType: "application/pdf", since: "2026-11-27T17:00:00.000Z" },
];

describe("off-platform receipt copies", () => {
  it("keeps the platform path under a finance folder per bucket", () => {
    expect(offsiteKey("expense-receipts", "e1/a.jpg")).toBe("finance/expense-receipts/e1/a.jpg");
    expect(offsiteKey("finance-documents", "vehicles/v1/c.pdf")).toBe("finance/finance-documents/vehicles/v1/c.pdf");
  });

  it("lists files without a copy, oldest first, matching bucket and path together", () => {
    const pending = pendingFiles(files, [{ bucket: "expense-receipts", path: "e2/b.pdf" }, { bucket: "expense-receipts", path: "vehicles/v1/c.pdf" }]);
    expect(pending.map((file) => file.path)).toEqual(["e1/a.jpg", "vehicles/v1/c.pdf"]);
    expect(pendingFiles(files, []).map((file) => file.path)).toEqual(["e1/a.jpg", "e2/b.pdf", "vehicles/v1/c.pdf"]);
  });

  it("accepts a copy only when the stored checksum matches", () => {
    expect(sameChecksum('"0cc175b9c0f1b6a831c399e269772661"', "0cc175b9c0f1b6a831c399e269772661")).toBe(true);
    expect(sameChecksum("0CC175B9C0F1B6A831C399E269772661", "0cc175b9c0f1b6a831c399e269772661")).toBe(true);
    expect(sameChecksum('"0cc175b9c0f1b6a831c399e269772661-1"', "0cc175b9c0f1b6a831c399e269772661")).toBe(false);
    expect(sameChecksum(null, "0cc175b9c0f1b6a831c399e269772661")).toBe(false);
  });

  it("flags files still without a copy two hours after upload", () => {
    const now = Date.parse("2026-11-27T18:30:00.000Z");
    expect(offsiteStatus(files, [{ bucket: "expense-receipts", path: "e2/b.pdf" }], now)).toEqual({ total: 3, copied: 1, late: 1 });
    expect(offsiteStatus(files, [], Date.parse("2026-11-27T19:00:00.000Z"))).toEqual({ total: 3, copied: 0, late: 3 });
    expect(offsiteStatus([], [], now)).toEqual({ total: 0, copied: 0, late: 0 });
  });

  it("names the file type from the extension", () => {
    expect(typeFromPath("vehicles/v1/c.PDF")).toBe("application/pdf");
    expect(typeFromPath("vehicles/v1/c.heic")).toBe("image/heic");
    expect(typeFromPath("vehicles/v1/c")).toBe("application/octet-stream");
  });
});
