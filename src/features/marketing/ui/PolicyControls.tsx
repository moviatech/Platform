"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { checkNextArticle } from "../ai-actions";
import { newSweep, sweepNext } from "../sweep-math";

const button = "h-9 shrink-0 whitespace-nowrap rounded-pill px-4 text-[13px] hairline hover:border-ink/25 disabled:opacity-50";

const maxSteps = 60;

type Labels = { checkAll: string; stop: string; progress: string; finished: string; partial: string; status: Record<string, string> };

export function PolicyAllButton({ labels }: { labels: Labels }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const stopped = useRef(false);

  const run = async () => {
    stopped.current = false;
    setRunning(true);
    let sweep = newSweep();
    let shown: string | null = null;
    let final: string | null = null;
    const fill = (text: string, left: number) => text.replace("{done}", String(sweep.checked)).replace("{left}", String(left)).replace("{failed}", String(sweep.failed.length));
    const closing = () => (sweep.failed.length ? fill(labels.partial, 0) : labels.finished);
    for (let step = 0; step < maxSteps && !stopped.current; step += 1) {
      const result = await checkNextArticle(sweep.failed).catch(() => ({ status: "failed" as const, slug: null, left: 0 }));
      const next = sweepNext(sweep, result);
      sweep = next.sweep;
      const label = Object.hasOwn(labels.status, result.status) ? labels.status[result.status] : labels.status.failed;
      if (next.stop === "end") final = closing();
      if (next.stop === "failures") final = result.status === "failed" ? closing() : `${closing()} · ${label}`;
      if (next.stop === "status") final = shown ? `${shown} · ${label}` : label;
      if (next.stop) break;
      shown = fill(labels.progress, result.left + sweep.failed.length);
      setMessage(shown);
    }
    setRunning(false);
    if (final) setMessage(final);
    router.refresh();
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-policy-all="">
      {running ? (
        <button
          type="button"
          className={button}
          onClick={() => {
            stopped.current = true;
          }}
        >
          {labels.stop}
        </button>
      ) : (
        <button type="button" className={button} onClick={() => void run()}>
          {labels.checkAll}
        </button>
      )}
      {message && (
        <span className="text-[12px] text-muted" role="status" data-policy-all-message="" data-running={running ? "" : undefined}>
          {message}
        </span>
      )}
    </div>
  );
}
