export type AiSource = { url: string; title: string };

export type AiOutputItem = {
  type: string;
  action?: { sources?: Array<{ url?: string }> | null } | null;
  content?: Array<{ type: string; text?: string; annotations?: Array<{ type: string; url?: string; title?: string }> | null }>;
};

function cleanUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    url.search = url.search
      .slice(1)
      .split("&")
      .filter((pair) => pair !== "utm_source=openai")
      .join("&");
    if (url.hash.startsWith("#:~:")) url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function pages(entries: Array<{ url?: string; title?: string }>): AiSource[] {
  const found = new Map<string, AiSource>();
  for (const entry of entries) {
    const url = entry.url ? cleanUrl(entry.url) : null;
    if (!url) continue;
    const key = url.split("#")[0];
    if (!found.has(key)) found.set(key, { url, title: (entry.title ?? "").trim() });
  }
  return [...found.values()];
}

export function outputText(output: AiOutputItem[] | undefined) {
  return (output ?? [])
    .flatMap((item) => item.content ?? [])
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

export function citedSources(output: AiOutputItem[] | undefined): AiSource[] {
  return pages(
    (output ?? [])
      .flatMap((item) => item.content ?? [])
      .filter((part) => part.type === "output_text")
      .flatMap((part) => part.annotations ?? [])
      .filter((note) => note.type === "url_citation"),
  );
}

export function searchedSources(output: AiOutputItem[] | undefined): AiSource[] {
  return pages((output ?? []).filter((item) => item.type === "web_search_call").flatMap((item) => (item.action?.sources ?? []).map((source) => ({ url: source.url }))));
}
