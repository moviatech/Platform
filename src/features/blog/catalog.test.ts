import { describe, expect, it } from "vitest";
import { matchesPost, viewCounts } from "./catalog";

describe("viewCounts", () => {
  it("adds up the week and keeps today apart", () => {
    const counts = viewCounts(
      [
        { slug: "a", day: "2026-12-03", count: 4 },
        { slug: "a", day: "2026-12-04", count: 3 },
        { slug: "b", day: "2026-12-02", count: 5 },
      ],
      "2026-12-04",
    );
    expect([counts.get("a"), counts.get("b"), counts.get("c")]).toEqual([{ today: 3, last7: 7 }, { today: 0, last7: 5 }, undefined]);
    expect(viewCounts([], "2026-12-04").size).toBe(0);
  });
});

describe("matchesPost", () => {
  const post = { slug: "tesla-fsd-v14-2026-updates", title_zh: "Tesla FSD v14 又升级了", title_en: "Tesla FSD v14 Updates" };

  it("searches the slug and both titles without caring about case", () => {
    expect(matchesPost(post, "fsd V14")).toBe(true);
    expect(matchesPost(post, "升级")).toBe(true);
    expect(matchesPost(post, "2026-updates")).toBe(true);
    expect(matchesPost(post, "  ")).toBe(true);
    expect(matchesPost(post, "cybertruck")).toBe(false);
  });
});
