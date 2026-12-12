import type { Metadata } from "next";
import { PageHeader } from "@/components/ops/PageHeader";
import { aiState, aiTokens } from "@/features/marketing/ai";
import { briefExpired } from "@/features/marketing/alerts-math";
import { loadBriefs, type StoredBrief } from "@/features/marketing/brief";
import Link from "next/link";
import { staleArticles } from "@/features/marketing/review";
import { PolicyAllButton } from "@/features/marketing/ui/PolicyControls";
import { loadTopics } from "@/features/marketing/topics";
import { loadTrends, openTrendRun } from "@/features/marketing/trends";
import { TrendCards } from "@/features/marketing/ui/TrendCards";
import { TrendButtons } from "@/features/marketing/ui/TrendControls";
import { TopicCards } from "@/features/marketing/ui/TopicCards";
import { TopicButtons } from "@/features/marketing/ui/TopicControls";
import { formatDateTime } from "@/lib/utils/format";
import { exact } from "@/features/marketing/figures";
import { marketingMessages } from "@/features/marketing/i18n";
import { fill } from "@/features/marketing/text";
import { AiControls } from "@/features/marketing/ui/AiControls";
import { BriefExpired, BriefFlag, BriefView } from "@/features/marketing/ui/BriefView";
import { Panel } from "@/features/marketing/ui/parts";
import { can, requirePagePermission } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "AI insights" };

export default async function InsightsPage() {
  const session = await requirePagePermission("marketing.view");
  const { locale, messages } = await marketingMessages();
  const t = messages.insights;
  const g = messages.google;
  const [briefs, state, topics, trends, pendingTrend, stale, tokens] = await Promise.all([loadBriefs(13), aiState(), loadTopics(), loadTrends(), openTrendRun(), staleArticles(locale).catch(() => []), aiTokens().catch(() => null)]);
  const tt = t.topics;
  const tr = t.trends;
  const manage = can(session, "marketing.manage");
  const [latest, ...older] = briefs;
  const labels = { points: t.points, actions: t.actions, flagged: t.flagged };
  const week = (brief: StoredBrief) => fill(t.week, { start: brief.start, end: brief.end });

  return (
    <>
      <PageHeader title={t.title} />
      <div className="grid gap-5 xl:grid-cols-3">
        <Panel
          title={t.brief}
          className="xl:col-span-2"
          aside={
            latest ? (
              <span className="flex items-center gap-2 text-[12px] text-muted" data-brief-week="">
                {week(latest)}
                <BriefExpired expired={briefExpired(latest.end, new Date())} label={t.expired} />
                <BriefFlag flags={latest.flags} label={t.flagged} />
              </span>
            ) : undefined
          }
        >
          <div data-brief={latest?.key ?? ""}>{latest ? <BriefView brief={latest.content[locale]} labels={labels} /> : <p className="text-sm text-muted">{g.none}</p>}</div>
        </Panel>

        <Panel title={t.usage}>
          <p className="text-[1.7rem] leading-none font-semibold tracking-tight tabular-nums" data-usage="">
            {fill(t.usageValue, { used: exact(state.used, locale), limit: exact(state.limit, locale) })}
          </p>
          <p className="mt-2 text-[13px] text-muted tabular-nums" data-usage-trends="">
            {fill(t.trendsUsage, { used: exact(state.trendsUsed, locale), limit: exact(state.trendsLimit, locale) })}
          </p>
          {tokens !== null && tokens.counted > 0 && (
            <p className="mt-1 text-[13px] text-muted tabular-nums" data-usage-tokens="">
              {fill(t.tokensUsage, { input: exact(tokens.input, locale), output: exact(tokens.output, locale) })}
            </p>
          )}
          {manage && <AiControls limit={state.limit} trendsLimit={state.trendsLimit} labels={{ limit: t.limit, trendsLimit: t.trendsLimit, save: t.save, regenerate: t.regenerate, status: t.status }} />}
        </Panel>
      </div>

      <Panel title={tt.title} className="mt-5" aside={<TopicButtons manage={manage} exists={topics !== null} labels={{ generate: tt.generate, regenerate: tt.regenerate, status: tt.status }} />}>
        {topics ? (
          <>
            <p className="mb-3 text-[12px] text-muted" data-topics-at="">
              {fill(tt.generatedAt, { time: formatDateTime(topics.createdAt), start: topics.facts.window.start, end: topics.facts.window.end })}
            </p>
            {topics.topics.length ? (
              <TopicCards
                topics={topics.topics}
                facts={topics.facts}
                locale={locale}
                editable={can(session, "blog.manage")}
                labels={{ keywords: tt.keywords, queries: tt.queries, impressions: tt.impressions, position: tt.position, existing: tt.existing, fresh: tt.fresh, copy: tt.copy, copied: tt.copied, copyLabels: tt.copyLabels }}
              />
            ) : (
              <p className="text-sm text-muted">{g.none}</p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted">{g.none}</p>
        )}
      </Panel>

      <Panel title={tr.title} className="mt-5" aside={<TrendButtons manage={manage} exists={trends !== null} pending={pendingTrend?.id ?? null} labels={{ find: tr.find, refind: tr.refind, status: tr.status }} />}>
        {trends ? (
          <>
            <p className="mb-3 text-[12px] text-muted" data-trends-at="">
              {fill(tr.generatedAt, { time: formatDateTime(trends.createdAt) })}
            </p>
            <TrendCards trends={trends.trends} labels={{ badge: tr.badge, why: tr.why, source: tr.source, copy: tt.copy, copied: tt.copied, copyLabels: tr.copyLabels }} />
          </>
        ) : (
          <p className="text-sm text-muted">{g.none}</p>
        )}
      </Panel>

      <Panel title={t.stale.title} className="mt-5" aside={can(session, "blog.manage") ? <PolicyAllButton labels={{ checkAll: t.stale.checkAll, stop: t.stale.stop, progress: t.stale.progress, finished: t.stale.finished, partial: t.stale.partial, status: messages.blog.editor.checkup.status }} /> : undefined}>
        {stale.length ? (
          <div className="divide-y divide-ink/[0.06]" data-stale="">
            {stale.map((item) => (
              <div key={item.slug} className="py-3" data-stale-slug={item.slug}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/marketing/blog/${item.slug}`} className="font-medium text-gold hover:underline">
                    {item.title}
                  </Link>
                  <span className="text-[12px] text-muted">
                    {fill(t.stale.issues, { count: item.issues.length })} · {fill(t.stale.checkedAt, { time: formatDateTime(item.checkedAt) })}
                  </span>
                </div>
                <ul className="mt-1 space-y-1 text-[13px]">
                  {item.issues.slice(0, 3).map((issue) => (
                    <li key={issue.sentence}>
                      「{issue.sentence}」<span className="text-muted"> {issue.problem || issue.current}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">{t.stale.none}</p>
        )}
      </Panel>

      <Panel title={t.history} className="mt-5">
        {older.length ? (
          <div className="divide-y divide-ink/[0.06]" data-history="">
            {older.map((brief) => (
              <details key={brief.key} data-brief-key={brief.key} className="py-3">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
                  <span className="text-[12px] text-muted tabular-nums">{week(brief)}</span>
                  <span className="font-medium">{brief.content[locale].headline}</span>
                  <BriefFlag flags={brief.flags} label={t.flagged} />
                </summary>
                <div className="mt-3">
                  <BriefView brief={brief.content[locale]} labels={labels} />
                </div>
              </details>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">{g.none}</p>
        )}
      </Panel>
    </>
  );
}
