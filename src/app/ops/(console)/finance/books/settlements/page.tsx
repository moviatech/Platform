import { redirect } from "next/navigation";

export default function MovedPage() {
  redirect("/finance/books?open=settlements");
}
