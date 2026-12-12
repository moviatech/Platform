import type { Metadata } from "next";
import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ops/PageHeader";
import { QueryFilters } from "@/components/ops/QueryFilters";
import { blogCategories } from "@/features/blog/blocks";
import { FeaturedToggle } from "@/features/blog/BlogRowActions";
import { matchesPost } from "@/features/blog/catalog";
import { ListDrop } from "@/features/blog/DropVeil";
import { listBlogRows, maxFeatured, type BlogState } from "@/features/blog/queries";
import { googleStatus } from "@/features/marketing/google/config";
import { marketingMessages } from "@/features/marketing/i18n";
import { loadBlogSearch } from "@/features/marketing/search";
import { fill } from "@/features/marketing/text";
import { loadBlogLanding } from "@/features/marketing/traffic";
import { can, requirePagePermission } from "@/lib/auth/staff";
import { formatDateTime } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Blog" };

const grid = "@3xl:grid-cols-[minmax(0,1fr)_4.5rem_4rem_9rem_7.25rem_3.75rem] @min-[70rem]:grid-cols-[minmax(0,1fr)_7rem_7.5rem_5rem_5rem_9rem_9rem_5rem]";

const wide = "hidden @min-[70rem]:block";

const tones: Record<BlogState, BadgeTone> = { draft: "neutral", scheduled: "info", published: "success" };

type Props = { searchParams: Promise<{ q?: string; category?: string; status?: string }> };

function Views({ total, today, label, className }: { total: number; today: number; label: string; className: string }) {
  return (
    <span className={`relative tabular-nums ${className}`}>
      {total.toLocaleString("en-US")}
      {today > 0 && (
        <span title={fill(label, { count: today })} data-today="" className="ml-1.5 text-[11px] font-medium text-status-available @3xl:absolute @3xl:top-1/2 @3xl:left-full @3xl:-translate-y-1/2">
          +{today.toLocaleString("en-US")}
        </span>
      )}
    </span>
  );
}

export default async function BlogPage({ searchParams }: Props) {
  const session = await requirePagePermission("blog.manage");
  const filters = await searchParams;
  const connected = googleStatus();
  const insight = can(session, "marketing.view");
  const [{ locale, messages }, all, found, landed] = await Promise.all([
    marketingMessages(),
    listBlogRows(),
    insight && connected.search ? loadBlogSearch().then((result) => result.value).catch(() => null) : null,
    insight && connected.analytics ? loadBlogLanding().then((result) => result.value).catch(() => null) : null,
  ]);
  const t = messages.blog;
  const categoryLabels: Record<string, string> = t.category;
  const featuredCount = all.filter((row) => row.featured).length;
  const rows = all.filter((row) => {
    if (!matchesPost(row, filters.q ?? "")) return false;
    if (filters.category && row.category !== filters.category) return false;
    if (filters.status === "featured") return row.featured;
    if (filters.status && row.state !== filters.status) return false;
    return true;
  });
  const totals = { views: rows.reduce((sum, row) => sum + row.views, 0), today: rows.reduce((sum, row) => sum + row.today, 0), last7: rows.reduce((sum, row) => sum + row.last7, 0) };

  return (
    <>
      <PageHeader
        title={t.title}
        actions={
          <ButtonLink href="/marketing/blog/new" size="sm">
            {t.new}
          </ButtonLink>
        }
      />
      <ListDrop label={t.create.drop} />
      <QueryFilters
        search={{ name: "q", placeholder: t.filters.search }}
        selects={[
          { name: "category", label: t.columns.category, options: blogCategories.map((key) => ({ value: key, label: t.category[key] })) },
          { name: "status", label: t.columns.status, options: [...(["draft", "scheduled", "published"] as const).map((key) => ({ value: key, label: t.state[key] })), { value: "featured", label: t.filters.featured }] },
        ]}
      />
      {rows.length === 0 ? (
        <div className="card px-6 py-14 text-center text-sm text-muted">{t.empty}</div>
      ) : (
        <div className="@container card overflow-hidden">
          <div className={`hidden gap-4 border-b border-ink/[0.07] bg-pearl/60 px-5 py-2.5 text-[11px] font-medium tracking-[0.12em] text-muted uppercase @3xl:grid ${grid}`}>
            <span>{t.columns.title}</span>
            <span className={wide}>{t.columns.category}</span>
            <span className={wide}>{t.columns.published}</span>
            <span className="text-right">{t.columns.views}</span>
            <span className="text-right">{t.columns.last7}</span>
            <span>
              {t.columns.featured} {featuredCount}/{maxFeatured}
            </span>
            <span>{t.columns.status}</span>
            <span className="text-right">{t.columns.actions}</span>
          </div>
          <ul className="divide-y divide-ink/[0.06]">
            {rows.map((row) => {
              const title = (locale === "zh" ? row.title_zh : row.title_en) || row.title_en || row.title_zh || row.slug;
              const searched = found?.[row.slug];
              const bookings = landed?.[row.slug]?.keyEvents;
              const category = row.category ? (categoryLabels[row.category] ?? row.category) : "—";
              const published = row.published_at ? formatDateTime(row.published_at) : "—";
              return (
                <li key={row.slug}>
                  <div className={`grid grid-cols-2 gap-x-4 gap-y-1.5 px-5 py-3.5 text-sm @3xl:items-center ${grid}`}>
                    <div className="col-span-2 min-w-0 @3xl:col-span-1">
                      <Link href={`/marketing/blog/${row.slug}`} title={title} className="line-clamp-2 font-medium break-words hover:text-gold">
                        {title}
                      </Link>
                      <p className="mt-1 hidden gap-x-3 text-[12px] text-muted @3xl:flex @min-[70rem]:hidden">
                        <span>{category}</span>
                        <span>{published}</span>
                      </p>
                      {(searched || bookings !== undefined) && (
                        <p className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-muted tabular-nums">
                          {searched && (
                            <>
                              <span>
                                {t.search.clicks} {searched.clicks}
                              </span>
                              <span>
                                {t.search.impressions} {searched.impressions}
                              </span>
                              <span>
                                {t.search.position} {searched.position.toFixed(1)}
                              </span>
                            </>
                          )}
                          {bookings !== undefined && (
                            <span>
                              {t.search.bookings} {Math.round(bookings)}
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                    <span className="text-[13px] text-charcoal @3xl:hidden @min-[70rem]:block">{category}</span>
                    <span className="text-right text-[13px] text-muted @3xl:hidden @min-[70rem]:block @min-[70rem]:text-left">{published}</span>
                    <Views total={row.views} today={row.today} label={t.sinceYesterday} className="text-[13px] text-charcoal @3xl:text-right" />
                    <span className="text-right text-[13px] tabular-nums text-charcoal">{row.last7.toLocaleString("en-US")}</span>
                    <span>{row.state === "published" ? <FeaturedToggle slug={row.slug} featured={row.featured} canFeature={featuredCount < maxFeatured} labels={t.row} /> : <span className="text-muted">—</span>}</span>
                    <span className="flex flex-wrap justify-end gap-1 @3xl:justify-start">
                      <Badge tone={tones[row.state]}>{t.state[row.state]}</Badge>
                      {row.dirty && <Badge tone="gold">{t.dirty}</Badge>}
                    </span>
                    <span className="col-span-2 text-right @3xl:col-span-1">
                      <ButtonLink href={`/marketing/blog/${row.slug}`} size="sm" variant="secondary" className="h-7 px-2.5 text-xs">
                        {t.row.edit}
                      </ButtonLink>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className={`hidden items-center gap-4 border-t border-ink/[0.07] bg-pearl/40 px-5 py-2.5 text-[13px] @3xl:grid ${grid}`}>
            <span className="font-medium">{t.total}</span>
            <span className={wide} />
            <span className={wide} />
            <Views total={totals.views} today={totals.today} label={t.sinceYesterday} className="text-right" />
            <span className="text-right tabular-nums">{totals.last7.toLocaleString("en-US")}</span>
          </div>
        </div>
      )}
    </>
  );
}
