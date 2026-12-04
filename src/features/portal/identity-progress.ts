type Check = { status: string; last_error: { code?: string | null } | null };

export function identityProgress(check: Check | null) {
  if (!check || check.status === "canceled") return "PENDING";
  if (check.status !== "requires_input") return "SUBMITTED";
  return check.last_error && check.last_error.code !== "abandoned" ? "REJECTED" : "PENDING";
}
