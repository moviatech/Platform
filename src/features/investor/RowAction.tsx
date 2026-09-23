"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

export function RowAction({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span>
        <button type="button" onClick={() => setOpen((value) => !value)} className={cn("whitespace-nowrap rounded-pill px-3 py-1 text-[12px] font-medium", open ? "bg-ink text-white" : "bg-white text-ink hairline hover:border-ink/25")}>
          {label}
        </button>
      </span>
      {open && <div className="rounded-xl bg-pearl/60 p-3 md:col-span-full">{children}</div>}
    </>
  );
}
