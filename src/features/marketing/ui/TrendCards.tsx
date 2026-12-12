import { safeHref } from "../alerts-math";
import { trendCopyText, type Trend, type TrendCopyLabels } from "../trends-math";
import { CopyButton } from "./TopicControls";

export type TrendLabels = { badge: string; why: string; source: string; copy: string; copied: string; copyLabels: TrendCopyLabels };

function SourceAddress({ url }: { url: string }) {
  const href = safeHref(url);
  if (!href) return <span className="block text-muted">{url}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="block text-muted underline-offset-2 hover:text-gold hover:underline">
      {url}
    </a>
  );
}

export function TrendCards({ trends, labels }: { trends: Trend[]; labels: TrendLabels }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-trends="">
      {trends.map((trend, index) => (
        <article key={index} className="min-w-0 rounded-[12px] p-4 hairline" data-trend={index}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="mb-1 inline-block rounded-pill bg-gold/10 px-2 py-0.5 text-[11px] font-medium text-gold">{labels.badge}</span>
              <h3 className="font-semibold" data-trend-title="">
                {trend.titleZh}
              </h3>
              <p className="text-[13px] text-muted">{trend.titleEn}</p>
            </div>
            <CopyButton text={trendCopyText(trend, labels.copyLabels)} labels={{ copy: labels.copy, copied: labels.copied }} />
          </div>
          <p className="mt-2 text-sm text-ink/80" data-trend-angle="">
            {trend.angle}
          </p>
          <p className="mt-3 text-[12px] text-muted">{labels.why}</p>
          <p className="text-sm" data-trend-why="">
            {trend.why}
          </p>
          <p className="mt-3 text-sm" data-trend-keywords="">
            {[...trend.keywordsZh, ...trend.keywordsEn].join(" · ")}
          </p>
          <p className="mt-3 text-[12px] text-muted">{labels.source}</p>
          <p className="break-all text-[13px]" data-trend-source="">
            {trend.source.title}
            <SourceAddress url={trend.source.url} />
          </p>
        </article>
      ))}
    </div>
  );
}
