"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Field";
import { addShiftNote } from "./shift-note-actions";

export function ShiftNoteForm() {
  const t = useTranslations("overview");
  const common = useTranslations("common");
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button type="button" size="sm" variant="secondary" className="mt-3" onClick={() => setOpen(true)}>
        {t("shiftNoteAdd")}
      </Button>
    );
  }
  return (
    <form
      action={async (form) => {
        await addShiftNote(form);
        setOpen(false);
      }}
      className="mt-3 flex flex-col gap-2"
    >
      <Textarea name="body" required maxLength={2000} autoFocus placeholder={t("shiftNotePlaceholder")} className="min-h-12" />
      <span className="flex items-center gap-2">
        <Button type="submit" size="sm">
          {common("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          {common("cancel")}
        </Button>
      </span>
    </form>
  );
}
