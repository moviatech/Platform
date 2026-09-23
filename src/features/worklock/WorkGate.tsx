import type { ReactNode } from "react";
import { enterWork, type WorkKind } from "./service";
import { WorkBusy, WorkHeartbeat } from "./WorkClient";

export async function WorkGate({ kind, entityId, user, children }: { kind: WorkKind; entityId: string; user: { userId: string; displayName: string }; children: ReactNode }) {
  const state = await enterWork(kind, entityId, user);
  if (!state.mine) return <WorkBusy kind={kind} entityId={entityId} name={state.holderName} minutes={state.minutes} />;
  return (
    <>
      <WorkHeartbeat kind={kind} entityId={entityId} />
      {children}
    </>
  );
}
