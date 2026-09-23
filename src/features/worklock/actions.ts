"use server";

import { z } from "zod";
import { audit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth/staff";
import { requireScope } from "@/lib/auth/scope";
import { enterWork, type WorkKind } from "./service";

const input = z.object({ kind: z.enum(["handover", "prep"]), entityId: z.uuid() });

async function authorize(kind: WorkKind, entityId: string) {
  const session = await requirePermission(kind === "prep" ? "prep.manage" : "vehicle.inspect");
  await requireScope(session, kind === "prep" ? { prepTask: entityId } : { reservation: entityId });
  return session;
}

export async function keepWork(kind: WorkKind, entityId: string) {
  const parsed = input.safeParse({ kind, entityId });
  if (!parsed.success) return { mine: false };
  const session = await authorize(parsed.data.kind, parsed.data.entityId);
  const state = await enterWork(parsed.data.kind, parsed.data.entityId, session);
  return { mine: state.mine };
}

export async function takeWork(kind: WorkKind, entityId: string) {
  const parsed = input.safeParse({ kind, entityId });
  if (!parsed.success) return { ok: false };
  const session = await authorize(parsed.data.kind, parsed.data.entityId);
  const state = await enterWork(parsed.data.kind, parsed.data.entityId, session, true);
  await audit({
    actorUserId: session.userId,
    actorType: "STAFF",
    action: "work.taken_over",
    entityType: parsed.data.kind === "prep" ? "prep_task" : "reservation",
    entityId: parsed.data.entityId,
    metadata: { by: session.displayName, from: state.previous ?? null, kind: parsed.data.kind },
  });
  return { ok: state.mine };
}
