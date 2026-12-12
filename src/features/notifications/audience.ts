import type { Permission } from "@/lib/auth/permissions";

export const topics = ["ORDER", "MONEY", "INVESTOR"] as const;

export type Topic = (typeof topics)[number];

export const topicPermissions: Record<Topic, readonly Permission[]> = {
  ORDER: ["reservation.edit", "inbox.reply"],
  MONEY: ["payment.refund", "finance.view"],
  INVESTOR: ["investor.manage", "investor.finance"],
};

export const kindTopics: Record<string, readonly Topic[]> = {
  "reservation.requested": ["ORDER"],
  "reservation.waiting": ["ORDER"],
  "reservation.overdue": ["ORDER"],
  "reservation.cancelled": ["ORDER"],
  "reservation.cancelled_offline": ["ORDER", "MONEY"],
  "reservation.cancelled_error": ["ORDER", "MONEY"],
  "card.saved": ["ORDER"],
  "change.requested": ["ORDER"],
  "self_service.started": ["ORDER"],
  "self_service.returned": ["ORDER"],
  "payment.received": ["ORDER", "MONEY"],
  "refund.due": ["MONEY"],
  "damage.onsite": ["MONEY"],
  "payment.orphan_refunded": ["MONEY"],
  "payment.orphan_failed": ["MONEY"],
  "payment.closed_refunded": ["MONEY"],
  "payment.closed_failed": ["MONEY"],
  "payment.dispute_opened": ["MONEY"],
  "payment.dispute_won": ["MONEY"],
  "payment.dispute_lost": ["MONEY"],
  "payment.dispute_closed": ["MONEY"],
  investor_signup: ["INVESTOR"],
  investor_contribution_requested: ["INVESTOR"],
  investor_withdrawal_requested: ["INVESTOR"],
  investor_exit_requested: ["INVESTOR"],
  investor_message: ["INVESTOR"],
  investor_statement_disputed: ["INVESTOR"],
  investor_payout_created: ["INVESTOR"],
  investor_bank_requested: ["INVESTOR"],
  investor_bank_removal_requested: ["INVESTOR"],
};

export function topicsFor(permissions: ReadonlySet<Permission>): Topic[] {
  return topics.filter((topic) => topicPermissions[topic].some((permission) => permissions.has(permission)));
}

export function visibleKinds(permissions: ReadonlySet<Permission>): string[] | null {
  const mine = topicsFor(permissions);
  if (mine.length === topics.length) return null;
  return Object.entries(kindTopics)
    .filter(([, list]) => list.some((topic) => mine.includes(topic)))
    .map(([kind]) => kind);
}

export function seesKind(permissions: ReadonlySet<Permission>, kind: string) {
  const kinds = visibleKinds(permissions);
  return kinds === null || kinds.includes(kind);
}
