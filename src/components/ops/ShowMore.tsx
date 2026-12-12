"use client";

import { Children, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";

export function ShowMore({ limit = 5, className, children }: { limit?: number; className?: string; children: ReactNode }) {
  const t = useTranslations("common");
  const [all, setAll] = useState(false);
  const items = Children.toArray(children);
  return (
    <>
      <ol className={className}>{all ? items : items.slice(0, limit)}</ol>
      {!all && items.length > limit && (
        <Button type="button" size="sm" variant="secondary" className="mt-3" onClick={() => setAll(true)}>
          {t("showAll", { count: items.length })}
        </Button>
      )}
    </>
  );
}
