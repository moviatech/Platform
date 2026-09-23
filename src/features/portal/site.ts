import { websiteOrigin } from "@/lib/env";

export function siteLink(locale: string, path = "") {
  return `${websiteOrigin}/${locale === "zh" ? "zh" : "en"}${path}`;
}
