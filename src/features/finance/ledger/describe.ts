export type SourceStep = { key: "start" | "return" | "cancel" | "damage" | "rec" | "own" | "addl" | "amort"; value?: string };

export function sourceStep(sourceKey: string): SourceStep | null {
  const parts = sourceKey.split(":");
  if (parts[0] === "order") {
    const step = parts[2];
    if (step === "start" || step === "return" || step === "cancel" || step === "damage") return { key: step };
    if ((step === "rec" || step === "own" || step === "addl") && parts[3]) return { key: step, value: parts[3] };
    return null;
  }
  if (parts[0] === "expense" && parts[2] === "amort" && parts[3]) return { key: "amort", value: parts[3] };
  return null;
}
