import "server-only";
import { getLocale, getTranslations } from "next-intl/server";
import { listLocationChoices } from "@/features/locations/queries";
import { listColleagues } from "./queries";
import type { ThreadNames } from "./TeamList";

export async function loadThreadNames(): Promise<ThreadNames> {
  const [t, locale, colleagues, locations] = await Promise.all([getTranslations("inbox.team"), getLocale(), listColleagues(), listLocationChoices(null, false)]);
  return { all: t("all"), colleagues, locations: locations.map((item) => ({ id: item.id, name: locale === "zh" ? (item.name_zh ?? item.name) : item.name })) };
}
