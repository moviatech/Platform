"use client";

import { useEffect, useMemo, useState } from "react";
import { articleQueries } from "../actions";
import { articleReview, checkPolicy, reviewArticle } from "../ai-actions";
import { basicCheck, type QueryPlace, type ReviewLang, type ReviewLocale, type ReviewQuery, type StructureKind } from "../review-math";
import type { StoredPolicy, StoredReview } from "../review";

export type ReviewLabels = {
  basic: string;
  queries: string;
  place: Record<QueryPlace, string>;
  noQueries: string;
  links: string;
  linksValue: string;
  headings: string;
  headingsValue: string;
  headingsDiffer: string;
  kinds: Record<StructureKind, string>;
  ai: string;
  runAi: string;
  titles: string;
  description: string;
  fill: string;
  suggestLinks: string;
  mismatches: string;
  brand: string;
  nothing: string;
  policy: string;
  runPolicy: string;
  policyChecked: string;
  policyClean: string;
  current: string;
  older: string;
  locale: Record<ReviewLang, string>;
  status: Record<string, string>;
};

type State = { review: StoredReview | null; policy: StoredPolicy | null };

type Props = {
  slug: string;
  rev: number;
  draft: Record<ReviewLang, ReviewLocale>;
  withQueries: boolean;
  labels: ReviewLabels;
  beforeAi: () => Promise<boolean>;
  onFill: (lang: ReviewLang, field: "seoTitle" | "seoDescription", value: string) => Promise<boolean>;
};

const button = "h-8 shrink-0 whitespace-nowrap rounded-pill px-3 text-[12px] hairline hover:border-ink/25 disabled:opacity-50";

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));

export function ReviewPanel({ slug, rev, draft, withQueries, labels, beforeAi, onFill }: Props) {
  const [queries, setQueries] = useState<ReviewQuery[]>([]);
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<"review" | "policy" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (withQueries)
      void articleQueries(slug)
        .then((rows) => {
          if (active) setQueries((rows ?? []).map((row) => ({ key: row.key, impressions: row.impressions })));
        })
        .catch(() => undefined);
    void articleReview(slug)
      .then((found) => {
        if (active) setState(found);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [slug, withQueries]);

  const basic = useMemo(() => basicCheck(draft, queries), [draft, queries]);

  const run = async (kind: "review" | "policy") => {
    setBusy(kind);
    setMessage(null);
    const saved = await beforeAi().catch(() => false);
    if (!saved) {
      setBusy(null);
      setMessage(labels.status.unsaved);
      return;
    }
    const result = await (kind === "review" ? reviewArticle(slug) : checkPolicy(slug)).catch(() => ({ status: "failed" as const, state: null }));
    setBusy(null);
    if (result.state) setState(result.state);
    setMessage(Object.hasOwn(labels.status, result.status) ? labels.status[result.status] : labels.status.failed);
  };

  const fillIn = async (lang: ReviewLang, field: "seoTitle" | "seoDescription", value: string) => {
    setMessage(null);
    const done = await onFill(lang, field, value).catch(() => false);
    if (!done) setMessage(labels.status.unsaved);
  };

  const review = state?.review ?? null;
  const policy = state?.policy ?? null;

  return (
    <div className="space-y-6 text-[13px]" data-review="">
      <section data-review-basic="">
        <h3 className="mb-2 text-[12px] font-medium text-muted">{labels.basic}</h3>
        {withQueries && (
          <div className="mb-3">
            <p className="mb-1 text-[12px] text-muted">{labels.queries}</p>
            {basic.queries.length ? (
              <ul className="divide-y divide-ink/[0.05]" data-review-queries="">
                {basic.queries.map((item) => (
                  <li key={item.query} className="flex items-center justify-between gap-3 py-1.5" data-place={item.place}>
                    <span className="min-w-0 truncate">{item.query}</span>
                    <span className={item.place === "none" ? "shrink-0 text-status-danger" : "shrink-0 text-muted"}>{labels.place[item.place]}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">{labels.noQueries}</p>
            )}
          </div>
        )}
        <p data-review-links="">
          <span className="text-muted">{labels.links}</span> {fill(labels.linksValue, { zhSite: basic.links.zh.site, zhArticles: basic.links.zh.articles, enSite: basic.links.en.site, enArticles: basic.links.en.articles })}
        </p>
        <p data-review-headings="" data-match={basic.headingsMatch ? "" : undefined}>
          <span className="text-muted">{labels.headings}</span> {fill(labels.headingsValue, { zh: basic.headings.zh, en: basic.headings.en })}
          {!basic.headingsMatch && <span className="ml-2 text-status-danger">{labels.headingsDiffer}</span>}
        </p>
        {basic.differs.map((kind) => (
          <p key={kind} data-review-differs={kind}>
            <span className="text-muted">{labels.kinds[kind]}</span> {fill(labels.headingsValue, { zh: basic.structure.zh[kind], en: basic.structure.en[kind] })}
            <span className="ml-2 text-status-danger">{labels.headingsDiffer}</span>
          </p>
        ))}
      </section>

      <section data-review-ai="">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-[12px] font-medium text-muted">{labels.ai}</h3>
          <button type="button" className={button} disabled={busy !== null} aria-busy={busy === "review" || undefined} onClick={() => void run("review")}>
            {labels.runAi}
          </button>
        </div>
        {review && (
          <div className="space-y-3" data-review-result="" data-rev={review.rev}>
            {review.rev !== rev && <p className="text-[12px] text-muted">{labels.older}</p>}
            {(["zh", "en"] as const).map((lang) => (
              <div key={lang} data-review-locale={lang}>
                <p className="text-[12px] text-muted">
                  {labels.locale[lang]} · {labels.titles}
                </p>
                {review.result[lang].titles.map((title) => (
                  <div key={title} className="flex items-start justify-between gap-3 py-1" data-review-title="">
                    <span className="min-w-0">{title}</span>
                    <button type="button" className={button} onClick={() => void fillIn(lang, "seoTitle", title)}>
                      {labels.fill}
                    </button>
                  </div>
                ))}
                {review.result[lang].seoDescription && (
                  <div className="flex items-start justify-between gap-3 py-1" data-review-description="">
                    <span className="min-w-0">
                      <span className="text-muted">{labels.description}</span> {review.result[lang].seoDescription}
                    </span>
                    <button type="button" className={button} onClick={() => void fillIn(lang, "seoDescription", review.result[lang].seoDescription ?? "")}>
                      {labels.fill}
                    </button>
                  </div>
                )}
              </div>
            ))}
            {review.result.links.length > 0 && (
              <div data-review-links-suggested="">
                <p className="text-[12px] text-muted">{labels.suggestLinks}</p>
                {review.result.links.map((link) => (
                  <p key={`${link.locale}:${link.target}`} className="py-0.5">
                    {labels.locale[link.locale]} · {link.anchor} → /blog/{link.target}
                    <span className="block text-[12px] text-muted">{link.reason}</span>
                  </p>
                ))}
              </div>
            )}
            {review.result.mismatches.length > 0 && (
              <div data-review-mismatches="">
                <p className="text-[12px] text-muted">{labels.mismatches}</p>
                {review.result.mismatches.map((note) => (
                  <p key={note} className="py-0.5">
                    {note}
                  </p>
                ))}
              </div>
            )}
            {review.result.brand.length > 0 && (
              <div data-review-brand="">
                <p className="text-[12px] text-muted">{labels.brand}</p>
                {review.result.brand.map((item) => (
                  <p key={`${item.locale}:${item.quote}`} className="py-0.5">
                    {labels.locale[item.locale]} · 「{item.quote}」
                    <span className="block text-[12px] text-muted">{item.note}</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <section data-review-policy="">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-[12px] font-medium text-muted">{labels.policy}</h3>
          <button type="button" className={button} disabled={busy !== null} aria-busy={busy === "policy" || undefined} onClick={() => void run("policy")}>
            {labels.runPolicy}
          </button>
        </div>
        {policy && (
          <div data-policy-result="" data-rev={policy.rev}>
            {policy.rev !== rev && <p className="text-[12px] text-muted">{labels.older}</p>}
            <p className="text-[12px] text-muted">{fill(labels.policyChecked, { count: policy.checked })}</p>
            {policy.issues.length ? (
              policy.issues.map((issue) => (
                <div key={issue.sentence} className="mt-2 rounded-[12px] p-3 hairline" data-policy-issue="">
                  <p>
                    {labels.locale[issue.locale]} · 「{issue.sentence}」
                  </p>
                  {issue.problem && <p className="mt-1 text-status-danger">{issue.problem}</p>}
                  {issue.current && (
                    <p className="mt-1 text-muted">
                      {labels.current} {issue.current}
                    </p>
                  )}
                </div>
              ))
            ) : (
              <p className="mt-1">{labels.policyClean}</p>
            )}
          </div>
        )}
      </section>

      {message && (
        <p className="text-[12px] text-muted" role="status" data-review-message="">
          {message}
        </p>
      )}
      {!review && !policy && !busy && !message && <p className="text-muted">{labels.nothing}</p>}
    </div>
  );
}
