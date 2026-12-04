import { redirect } from "next/navigation";
import type { SearchParams } from "@/features/finance/moved";
import { isMonth } from "@/features/finance/report";

export default async function MovedPage({ searchParams }: { searchParams: SearchParams }) {
  const { month } = await searchParams;
  redirect(isMonth(month) ? `/finance/board?range=custom&from=${month}&to=${month}` : "/finance/board");
}
