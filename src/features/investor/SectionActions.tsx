"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

export type SectionAction = { key: string; label: string; content: ReactNode; open?: boolean };

export function SectionActions({ items }: { items: Array<SectionAction | false | null | undefined | "" | 0> }) {
  const shown = items.filter((item): item is SectionAction => Boolean(item));
  const [active, setActive] = useState<string | null>(() => shown.find((item) => item.open)?.key ?? null);
  if (shown.length === 0) return null;
  return (
    <div className="border-t border-ink/[0.07] px-4 py-3">
      <div className="flex flex-wrap gap-2">
        {shown.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-expanded={active === item.key}
            onClick={() => setActive(active === item.key ? null : item.key)}
            className={cn("rounded-pill border px-3.5 py-1 text-[13px] font-medium transition-colors", active === item.key ? "border-ink bg-ink text-white" : "border-ink/15 text-charcoal hover:border-ink/30")}
          >
            {item.label}
          </button>
        ))}
      </div>
      {shown.map((item) => (
        <div key={item.key} hidden={active !== item.key} className="mt-4">
          {item.content}
        </div>
      ))}
    </div>
  );
}
