"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { findTrends, pollTrends } from "../ai-actions";

const button = "h-9 rounded-pill px-4 text-[13px] hairline hover:border-ink/25 disabled:opacity-50";

const pollEveryMs = 4000;

const maxPolls = 70;

export function TrendButtons({ manage, exists, pending, labels }: { manage: boolean; exists: boolean; pending: string | null; labels: { find: string; refind: string; status: Record<string, string> } }) {
  const router = useRouter();
  const [runId, setRunId] = useState<string | null>(pending);
  const [seen, setSeen] = useState<string | null>(pending);
  const [message, setMessage] = useState<string | null>(pending ? labels.status.running : null);
  const [busy, setBusy] = useState(false);
  const polls = useRef(0);
  const statusRef = useRef(labels.status);
  useEffect(() => {
    statusRef.current = labels.status;
  }, [labels.status]);
  const say = (status: string) => setMessage(Object.hasOwn(statusRef.current, status) ? statusRef.current[status] : statusRef.current.failed);

  if (pending !== seen) {
    setSeen(pending);
    if (pending && !runId) {
      setRunId(pending);
      setMessage(labels.status.running);
    }
  }

  useEffect(() => {
    if (!runId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    polls.current = 0;
    const tick = async () => {
      if (stopped) return;
      polls.current += 1;
      const result = await pollTrends(runId).catch(() => ({ status: "pending" as const }));
      if (stopped) return;
      if (result.status === "pending" && polls.current < maxPolls) {
        timer = setTimeout(tick, pollEveryMs);
        return;
      }
      setRunId(null);
      const final = result.status === "pending" ? "timeout" : result.status;
      const texts = statusRef.current;
      setMessage(Object.hasOwn(texts, final) ? texts[final] : texts.failed);
      router.refresh();
    };
    timer = setTimeout(tick, pollEveryMs);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [runId, router]);

  const run = async (force: boolean) => {
    setBusy(true);
    const result = await findTrends(force).catch(() => ({ status: "failed" as const, runId: undefined }));
    setBusy(false);
    if (result.status === "started" && result.runId) {
      setRunId(result.runId);
      say("running");
      return;
    }
    say(result.status);
    if (result.status === "created") router.refresh();
  };

  const working = busy || runId !== null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-trend-controls="">
      <button type="button" disabled={working} aria-busy={working || undefined} className={button} data-force={exists && manage ? "" : undefined} onClick={() => run(exists && manage)}>
        {exists ? labels.refind : labels.find}
      </button>
      {message && (
        <span className="text-[12px] text-muted" data-trend-message="" data-running={runId ? "" : undefined} role="status">
          {message}
        </span>
      )}
    </div>
  );
}
