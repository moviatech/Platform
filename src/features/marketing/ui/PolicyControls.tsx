"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { checkNextArticle } from "../ai-actions";

const button = "h-9 shrink-0 whitespace-nowrap rounded-pill px-4 text-[13px] hairline hover:border-ink/25 disabled:opacity-50";

const maxSteps = 60;

type Labels = { checkAll: string; stop: string; progress: string; finished: string; status: Record<string, string> };

export function PolicyAllButton({ labels }: { labels: Labels }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const stopped = useRef(false);

  const run = async () => {
    stopped.current = false;
    setRunning(true);
    let checked = 0;
    let final: string | null = null;
    for (let step = 0; step < maxSteps && !stopped.current; step += 1) {
      const result = await checkNextArticle().catch(() => ({ status: "failed" as const, left: 0 }));
      if (result.status === "done") {
        final = labels.finished;
        break;
      }
      if (result.status !== "created" && result.status !== "exists") {
        final = Object.hasOwn(labels.status, result.status) ? labels.status[result.status] : labels.status.failed;
        break;
      }
      checked += 1;
      setMessage(labels.progress.replace("{done}", String(checked)).replace("{left}", String(result.left)));
      if (result.left === 0) {
        final = labels.finished;
        break;
      }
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
