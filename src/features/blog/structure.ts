import { sectionLabel } from "./handoff";

export type StructureCode = "heading_label" | "section_empty" | "task_item";

export type StructureIssue = { code: StructureCode; line: number; detail: string };

export const attentionCodes: readonly string[] = ["h2_mismatch", "heading_label", "section_empty", "task_item"];

type Row = { line: number; level: number; text: string };

export function structureIssues(markdown: string): StructureIssue[] {
  const rows: Row[] = [];
  let fenced = false;
  let boxed = false;
  let tasks = 0;
  let firstTask = 0;
  markdown.split(/\r?\n/).forEach((raw, index) => {
    const text = raw.trim();
    if (/^(?:```|~~~)/.test(text)) {
      fenced = !fenced;
      rows.push({ line: index + 1, level: 0, text });
      return;
    }
    if (fenced || !text) return;
    if (text.startsWith(":::")) boxed = text !== ":::";
    const heading = boxed ? null : /^(#{1,6})\s+(.*?)\s*#*$/.exec(text);
    if (!heading && /^[-*+]\s+\[[ xX]\]\s/.test(text)) {
      tasks += 1;
      firstTask ||= index + 1;
    }
    rows.push({ line: index + 1, level: heading ? heading[1].length : 0, text: heading ? heading[2] : text });
  });
  const issues: StructureIssue[] = [];
  rows.forEach((row, at) => {
    if (!row.level || !row.text) return;
    if (sectionLabel(row.text)) issues.push({ code: "heading_label", line: row.line, detail: row.text.slice(0, 80) });
    const next = rows[at + 1];
    if (!next || (next.level > 0 && next.level <= row.level)) issues.push({ code: "section_empty", line: row.line, detail: row.text.slice(0, 80) });
  });
  if (tasks) issues.push({ code: "task_item", line: firstTask, detail: String(tasks) });
  return issues.sort((a, b) => a.line - b.line);
}

export type SplitProblem = { code: string; locale?: "zh" | "en"; detail?: string };

export function splitProblems(handoff: { zh: { markdown: string } | null; en: { markdown: string } | null } | null): SplitProblem[] {
  if (!handoff || (!handoff.zh && !handoff.en)) return [];
  const problems: SplitProblem[] = [];
  const count = { zh: 0, en: 0 };
  for (const locale of ["zh", "en"] as const) {
    const part = handoff[locale];
    if (!part) {
      problems.push({ code: "missing_body", locale });
      continue;
    }
    let fenced = false;
    for (const line of part.markdown.split(/\r?\n/)) {
      if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
      else if (!fenced && /^\s{0,3}##\s+\S/.test(line)) count[locale] += 1;
    }
    for (const issue of structureIssues(part.markdown)) problems.push({ code: issue.code, locale, detail: issue.detail });
  }
  if (handoff.zh && handoff.en && count.zh !== count.en) problems.push({ code: "h2_mismatch", detail: `${count.zh} / ${count.en}` });
  return problems;
}
