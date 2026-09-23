import { redirect } from "next/navigation";
import { moved, type SearchParams } from "@/features/finance/moved";

export default async function MovedPage({ searchParams }: { searchParams: SearchParams }) {
  if (Object.keys(await searchParams).length > 0) return moved("/finance/books/orders", searchParams);
  redirect("/finance/board");
}
