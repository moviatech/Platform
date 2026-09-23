"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { getVerifiedCustomer } from "@/lib/auth/customer";
import { stripeConfigured } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { openIdentity } from "./identity";
import { preferenceKeys, readPreferences } from "./preferences";

export async function togglePreference(form: FormData) {
  const session = await getVerifiedCustomer();
  if (!session) redirect("/login");
  const key = String(form.get("key") ?? "");
  if (!(preferenceKeys as readonly string[]).includes(key)) return;
  const value = form.get("value") === "1";
  const supabase = createAdminClient();
  const { data } = await supabase.from("customers").select("preferences").eq("id", session.customerId).maybeSingle();
  const next = { ...readPreferences(data?.preferences), [key]: value };
  await supabase.from("customers").update({ preferences: next }).eq("id", session.customerId);
  await audit({ actorUserId: session.userId, actorType: "CUSTOMER", action: "customer.preferences_updated", entityType: "customer", entityId: session.customerId, metadata: { key, value } });
  revalidatePath("/account");
}

export async function startIdentityFromAccount() {
  const session = await getVerifiedCustomer();
  if (!session) redirect("/login");
  if (!stripeConfigured()) redirect("/account");
  redirect((await openIdentity(session, "/account?identity=submitted")) ?? "/account");
}
