export function matchesPost(post: { slug: string; title_zh: string; title_en: string }, term: string) {
  const query = term.trim().toLowerCase();
  if (!query) return true;
  return [post.slug, post.title_zh, post.title_en].some((value) => value.toLowerCase().includes(query));
}

export function viewCounts(rows: Array<{ slug: string; day: string; count: number }>, today: string) {
  const counts = new Map<string, { today: number; last7: number }>();
  for (const row of rows) {
    const entry = counts.get(row.slug) ?? { today: 0, last7: 0 };
    entry.last7 += row.count;
    if (row.day === today) entry.today += row.count;
    counts.set(row.slug, entry);
  }
  return counts;
}
