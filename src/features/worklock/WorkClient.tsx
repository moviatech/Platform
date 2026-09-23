"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { keepWork, takeWork } from "./actions";
import type { WorkKind } from "./service";

export function WorkHeartbeat({ kind, entityId }: { kind: WorkKind; entityId: string }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(async () => {
      const state = await keepWork(kind, entityId).catch(() => ({ mine: true }));
      if (!state.mine) router.refresh();
    }, 60000);
    return () => clearInterval(timer);
  }, [kind, entityId, router]);
  return null;
}

export function WorkBusy({ kind, entityId, name, minutes }: { kind: WorkKind; entityId: string; name: string; minutes: number }) {
  const t = useTranslations("work");
  const router = useRouter();
  const [pending, start] = useTransition();
  const take = () => {
    if (!window.confirm(t("confirm", { name }))) return;
    start(async () => {
      await takeWork(kind, entityId);
      router.refresh();
    });
  };
  return (
    <div className="card mb-5 flex flex-wrap items-center justify-between gap-3 px-5 py-4" role="alert">
      <p className="text-sm">{t("busy", { name, minutes })}</p>
      <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={take}>
        {t("take")}
      </Button>
    </div>
  );
}
