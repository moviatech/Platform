import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { generate, generateWithSources, generateWithUsage, readWithSources, startWithSources, waitSeconds } = await import("./openai");

const message = (text: string, annotations: unknown[] = []) => ({ type: "message", content: [{ type: "output_text", text, annotations }] });

function reply(body: unknown, status = 200) {
  process.env.OPENAI_API_KEY = "test-key";
  const fetcher = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

const input = { instructions: "Be brief.", prompt: "Hello" };

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
});

describe("waitSeconds", () => {
  it("reads the wait from a provider rate-limit message", () => {
    expect(waitSeconds("Limit 100000, Used 99683, Requested 7891. Please try again in 54h31m58.08s. Visit")).toBeCloseTo(54 * 3600 + 31 * 60 + 58.08, 2);
    expect(waitSeconds("Please try again in 6m0s.")).toBe(360);
    expect(waitSeconds("Please try again in 1.2s.")).toBeCloseTo(1.2, 5);
    expect(waitSeconds("Please try again in 412ms.")).toBeCloseTo(0.412, 5);
  });

  it("returns null when the message has no wait", () => {
    expect(waitSeconds("You exceeded your current quota")).toBeNull();
    expect(waitSeconds(undefined)).toBeNull();
  });
});

describe("token usage", () => {
  it("comes back with the text, and generate still returns only the text", async () => {
    reply({ status: "completed", output: [message("Hi there.")], usage: { input_tokens: 120, output_tokens: 30, total_tokens: 150 } });
    expect(await generateWithUsage(input)).toEqual({ text: "Hi there.", usage: { input: 120, output: 30, total: 150 } });
    expect(await generate(input)).toBe("Hi there.");
  });

  it("is null when the provider sent none, and the total falls back to the sum", async () => {
    reply({ status: "completed", output: [message("Hi.")] });
    expect(await generateWithUsage(input)).toEqual({ text: "Hi.", usage: null });
    reply({ status: "completed", output: [message("Hi.")], usage: null });
    expect((await generateWithUsage(input)).usage).toBeNull();
    reply({ status: "completed", output: [message("Hi.")], usage: { input_tokens: 7, output_tokens: 5 } });
    expect((await generateWithUsage(input)).usage).toEqual({ input: 7, output: 5, total: 12 });
    reply({ status: "completed", output: [message("Hi.")], usage: { input_tokens: "7", output_tokens: -1 } });
    expect((await generateWithUsage(input)).usage).toBeNull();
  });

  it("still fails on an empty reply", async () => {
    reply({ status: "completed", output: [], usage: { input_tokens: 5, output_tokens: 0, total_tokens: 5 } });
    await expect(generateWithUsage(input)).rejects.toThrow("empty");
    await expect(generate(input)).rejects.toThrow("empty");
  });

  it("rides along with a web-search answer, with and without the search", async () => {
    const fetcher = reply({ status: "completed", output: [{ type: "web_search_call" }, message("Found.", [{ type: "url_citation", url: "https://example.org/a", title: "A" }])], usage: { input_tokens: 2000, output_tokens: 100, total_tokens: 2100 } });
    expect(await generateWithSources(input)).toEqual({ text: "Found.", sources: [{ url: "https://example.org/a", title: "A" }], usage: { input: 2000, output: 100, total: 2100 } });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).tools).toEqual([{ type: "web_search" }]);
    const plain = reply({ status: "completed", output: [message("Plain.")], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } });
    expect(await generateWithSources({ ...input, webSearch: false })).toEqual({ text: "Plain.", sources: [], usage: { input: 10, output: 2, total: 12 } });
    expect(JSON.parse(String(plain.mock.calls[0][1]?.body)).tools).toBeUndefined();
  });

  it("is part of a finished background job and absent from the other states", async () => {
    reply({ id: "resp_abc123", status: "queued" });
    expect(await startWithSources(input)).toEqual({ id: "resp_abc123" });
    expect(await readWithSources("resp_abc123")).toEqual({ status: "pending" });
    reply({ id: "resp_abc123", status: "completed", output: [{ type: "web_search_call", action: { sources: [{ url: "https://example.org/b" }] } }, message("{}")], usage: { input_tokens: 22755, output_tokens: 980, total_tokens: 23735 } });
    expect(await readWithSources("resp_abc123")).toEqual({ status: "done", text: "{}", sources: [], searched: [{ url: "https://example.org/b", title: "" }], usage: { input: 22755, output: 980, total: 23735 } });
    reply({ id: "resp_abc123", status: "failed", error: { message: "Rate limit reached" }, usage: null });
    expect(await readWithSources("resp_abc123")).toEqual({ status: "failed", error: "Rate limit reached" });
  });
});
