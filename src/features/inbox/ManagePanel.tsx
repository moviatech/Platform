"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { FieldWrap, Select } from "@/components/ui/Field";
import { useReveal } from "@/components/ui/useReveal";
import { manageConversation, type ManageState } from "./actions";
import { conversationStatuses, mailboxes, type Conversation } from "./types";

type Props = {
  conversation: Pick<Conversation, "id" | "status" | "assigned_to" | "mailbox">;
  staff: Array<{ user_id: string; display_name: string }>;
  editable: boolean;
  domain: string;
};

function Shown({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium tracking-wide text-charcoal">{label}</span>
      <span className="text-[13px]">{value}</span>
    </div>
  );
}

export function ManagePanel({ conversation, staff, editable, domain }: Props) {
  const t = useTranslations("inbox");
  const common = useTranslations("common");
  const [state, action, pending] = useActionState<ManageState, FormData>(manageConversation, {});
  const reveal = useReveal(state);

  if (!reveal.open) {
    const assignee = staff.find((member) => member.user_id === conversation.assigned_to)?.display_name;
    return (
      <div className="flex flex-col gap-3.5">
        <Shown label={t("panel.status")} value={t(`status.${conversation.status}`)} />
        <Shown label={t("panel.assignee")} value={assignee ?? t("panel.unassigned")} />
        <Shown label={t("panel.mailbox")} value={`${conversation.mailbox}@${domain}`} />
        {editable && (
          <Button type="button" size="sm" variant="secondary" className="self-start" onClick={reveal.show}>
            {common("edit")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-3.5">
      <input type="hidden" name="conversationId" value={conversation.id} />
      <FieldWrap label={t("panel.status")} htmlFor="status">
        <Select id="status" name="status" defaultValue={conversation.status}>
          {conversationStatuses.map((status) => (
            <option key={status} value={status}>
              {t(`status.${status}`)}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("panel.assignee")} htmlFor="assignedTo">
        <Select id="assignedTo" name="assignedTo" defaultValue={conversation.assigned_to ?? ""}>
          <option value="">{t("panel.unassigned")}</option>
          {staff.map((member) => (
            <option key={member.user_id} value={member.user_id}>
              {member.display_name}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <FieldWrap label={t("panel.mailbox")} htmlFor="mailbox" hint={t("panel.mailboxHint")}>
        <Select id="mailbox" name="mailbox" defaultValue={conversation.mailbox}>
          {mailboxes.map((mailbox) => (
            <option key={mailbox} value={mailbox}>
              {mailbox}@{domain}
            </option>
          ))}
        </Select>
      </FieldWrap>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {common("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={reveal.hide}>
          {common("cancel")}
        </Button>
        {state.error && <span className="text-xs text-status-danger">!</span>}
      </div>
    </form>
  );
}
