import { describe, expect, it } from "vitest";
import { sectionLabel } from "./handoff";
import { attentionCodes, splitProblems, structureIssues } from "./structure";

const text = (...lines: string[]) => lines.join("\n");

describe("section labels", () => {
  it("recognises headings that name a language or an editor section", () => {
    for (const heading of ["C. English Version | Publication-ready article", "B. 中文版｜可发布正文", "English Version", "中文版", "A. 编辑用：标题与 SEO（不要复制到公开正文）", "发布前再次检查 / Final publishing checklist", "Editor notes"]) expect(sectionLabel(heading)).toBe(true);
  });

  it("leaves ordinary headings alone", () => {
    for (const heading of ["01｜Robotaxi 到底是什么？", "中文导航怎么设置", "English road signs you will see", "A. San Diego｜Mission Bay / Ski Beach", "参考资料", "References", "出发前检查清单", "Five things to check before your first ride", "English: Road signs", "英文：柜台常用句", "送车上门交付说明", "Delivery notes"]) expect(sectionLabel(heading)).toBe(false);
  });
});

describe("structure issues", () => {
  it("finds a leftover section label, an empty section and task items", () => {
    const markdown = text("开头一段。", "", "## 01｜先看路况", "", "出发前看一眼。", "", "## C. English Version | Publication-ready article", "", "## 参考资料", "", "1. 来源", "", "### 最后确认", "", "- [ ] 图片不含文字", "- [x] 链接测试完成");
    expect(structureIssues(markdown)).toEqual([
      { code: "heading_label", line: 7, detail: "C. English Version | Publication-ready article" },
      { code: "section_empty", line: 7, detail: "C. English Version | Publication-ready article" },
      { code: "task_item", line: 15, detail: "2" },
    ]);
  });

  it("accepts a heading followed by a deeper heading, and flags one at the very end", () => {
    expect(structureIssues(text("## 行程", "### 第一天", "早上出发。", "## 费用", "", "| a | b |", "| --- | --- |"))).toEqual([]);
    expect(structureIssues(text("正文。", "", "## 还没写"))).toEqual([{ code: "section_empty", line: 3, detail: "还没写" }]);
    expect(structureIssues(text("### 小节", "## 下一节", "内容"))).toEqual([{ code: "section_empty", line: 1, detail: "小节" }]);
  });

  it("ignores code blocks and boxes", () => {
    expect(structureIssues(text("## 示例", "```", "## English Version", "- [ ] 不算", "```", "", ":::faq", "### 押金多少？", "$500", ":::", "", "## 结尾", "完。"))).toEqual([]);
    expect(structureIssues("")).toEqual([]);
  });
});

describe("split problems", () => {
  it("reports each language and a heading count mismatch", () => {
    const zh = { markdown: text("正文。", "", "## 一", "内容", "", "## C. English Version", "", "## 参考资料", "1. 来源") };
    const en = { markdown: text("Body.", "", "## One", "Text", "", "## References", "1. Source") };
    expect(splitProblems({ zh, en })).toEqual([
      { code: "heading_label", locale: "zh", detail: "C. English Version" },
      { code: "section_empty", locale: "zh", detail: "C. English Version" },
      { code: "h2_mismatch", detail: "3 / 2" },
    ]);
  });

  it("says which language has no text and stays quiet for a clean pair", () => {
    expect(splitProblems({ zh: { markdown: "## 一\n内容" }, en: null })).toEqual([{ code: "missing_body", locale: "en" }]);
    expect(splitProblems({ zh: { markdown: "## 一\n内容" }, en: { markdown: "## One\nText" } })).toEqual([]);
    expect(splitProblems(null)).toEqual([]);
    expect(splitProblems({ zh: null, en: null })).toEqual([]);
  });

  it("counts section headings outside code blocks only", () => {
    const zh = { markdown: text("## 一", "内容", "", "```", "## 示例", "```", "", "## 二", "内容") };
    const en = { markdown: text("## One", "Text", "", "## Two", "Text") };
    expect(splitProblems({ zh, en })).toEqual([]);
  });

  it("lists the warnings that ask for a second look before publishing", () => {
    expect(attentionCodes).toEqual(["h2_mismatch", "heading_label", "section_empty", "task_item"]);
  });
});
