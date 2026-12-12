import { NextResponse } from "next/server";
import { can, getStaffSession } from "@/lib/auth/staff";
import { seesInvestorConversations } from "@/lib/auth/scope";
import { opsOrigin } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST() {
  const session = await getStaffSession();
  if (can(session, "inbox.view")) {
    let query = createAdminClient().from("conversations").update({ unread: false }).eq("unread", true);
    if (session.locationIds) query = query.in("location_id", session.locationIds);
    if (!seesInvestorConversations(session)) query = query.is("investor_id", null);
    await query;
  }
  return NextResponse.redirect(`${opsOrigin}/inbox`, 303);
}
