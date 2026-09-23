import { productionSupabaseRef } from "./env";

type Environment = { host: string | null; isStaging: boolean; supabaseUrl: string; stripeKey: string | undefined };

export function environmentMismatch({ host, isStaging, supabaseUrl, stripeKey }: Environment) {
  const name = (host ?? "").trim().toLowerCase().split(":")[0].replace(/\.+$/, "");
  const stagingHost = name.split(".")[0].endsWith("-staging");
  if (!isStaging) return stagingHost;
  if (supabaseUrl.toLowerCase().includes(productionSupabaseRef)) return true;
  if (/^\s*(sk|rk)_live_/i.test(stripeKey ?? "")) return true;
  const local = name === "localhost" || name === "127.0.0.1" || name.endsWith(".localhost");
  return !stagingHost && !local;
}
