"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";

const CloseContext = createContext<() => void>(() => undefined);

export const usePopupClose = () => useContext(CloseContext);

type Trigger = "primary" | "secondary" | "link" | "quiet";

const textTriggers: Record<"link" | "quiet", string> = {
  link: "text-[12px] text-gold hover:underline",
  quiet: "text-[12px] text-muted hover:text-status-danger",
};

export function Popup({
  label,
  title,
  children,
  trigger = "primary",
  wide = false,
  defaultOpen = false,
  closeHref,
  name,
}: {
  label: ReactNode;
  title: string;
  children: ReactNode;
  trigger?: Trigger;
  wide?: boolean;
  defaultOpen?: boolean;
  closeHref?: string;
  name?: string;
}) {
  const t = useTranslations("expenses");
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  const close = () => ref.current?.close();
  const onClose = () => {
    setOpen(false);
    if (closeHref) router.replace(closeHref, { scroll: false });
  };
  return (
    <>
      {trigger === "primary" || trigger === "secondary" ? (
        <Button type="button" size="sm" variant={trigger} onClick={() => setOpen(true)} data-popup={name}>
          {label}
        </Button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className={textTriggers[trigger]} data-popup={name}>
          {label}
        </button>
      )}
      <dialog ref={ref} onClose={onClose} data-dialog={name} className={cn("m-auto w-[calc(100vw-2rem)] rounded-card border border-ink/[0.07] bg-white p-0 text-left text-ink shadow-lift backdrop:bg-ink/30", wide ? "max-w-3xl" : "max-w-lg")}>
        {open && (
          <CloseContext.Provider value={close}>
            <div className="p-6">
              <div className="mb-5 flex items-center justify-between gap-4">
                <h2 className="text-[15px] font-semibold">{title}</h2>
                <button type="button" onClick={close} aria-label={t("close")} className="text-[20px] leading-none text-muted hover:text-ink">
                  ×
                </button>
              </div>
              {children}
            </div>
          </CloseContext.Provider>
        )}
      </dialog>
    </>
  );
}
