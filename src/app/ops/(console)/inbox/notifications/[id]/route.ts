import { NextResponse } from "next/server";
import { openStaffNotification } from "@/features/notifications/center";
import { getStaffSession } from "@/lib/auth/staff";
import { opsOrigin } from "@/lib/env";

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getStaffSession();
  const { id } = await context.params;
  const opened = /^[0-9a-f-]{36}$/i.test(id) ? await openStaffNotification(session, id) : null;
  return NextResponse.redirect(`${opsOrigin}${opened?.href ?? "/inbox?view=notifications"}`);
}
