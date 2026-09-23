alter table public.blog_posts alter column source set default 'cms';

create or replace function public.record_blog_view(p_slug text, p_title_zh text, p_title_en text, p_category text, p_published_at timestamptz, p_cover_url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.blog_posts set views = views + 1, last_viewed_at = now() where slug = p_slug;
  if not found then
    if not exists (select 1 from public.blog_articles a where a.slug = p_slug and a.status = 'PUBLISHED') then
      return;
    end if;
    insert into public.blog_posts (slug, title_zh, title_en, category, published_at, cover_url, source, hidden, views, last_viewed_at)
    values (p_slug, coalesce(p_title_zh, ''), coalesce(p_title_en, ''), p_category, p_published_at, p_cover_url, 'cms', p_slug like 'zz-mkt-%', 1, now())
    on conflict (slug) do update set views = public.blog_posts.views + 1, last_viewed_at = now();
  end if;

  insert into public.blog_post_views (slug, day, count)
  values (p_slug, (now() at time zone 'America/Los_Angeles')::date, 1)
  on conflict (slug, day) do update set count = public.blog_post_views.count + 1;
end
$$;

revoke all on function public.record_blog_view(text, text, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.record_blog_view(text, text, text, text, timestamptz, text) to service_role;

create function public.blog_media_orphans(p_days integer default 7, p_limit integer default 100)
returns table (name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'blog-media'
    and o.name ~ '^[a-z0-9-]+/[0-9a-f-]{36}[.](webp|jpg|png)$'
    and o.created_at < now() - make_interval(days => greatest(coalesce(p_days, 7), 1))
    and not exists (select 1 from public.blog_media m where m.path = o.name)
    and not exists (
      select 1
      from public.blog_articles a
      where position(o.name in a.draft::text) > 0
        or position(o.name in coalesce(a.live::text, '')) > 0
        or position(o.name in coalesce(a.live_draft::text, '')) > 0
    )
    and not exists (select 1 from public.blog_article_revisions r where position(o.name in r.draft::text) > 0)
    and not exists (select 1 from public.blog_posts p where position(o.name in coalesce(p.cover_url, '')) > 0)
  order by o.created_at
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

revoke all on function public.blog_media_orphans(integer, integer) from public, anon, authenticated;
grant execute on function public.blog_media_orphans(integer, integer) to service_role;
