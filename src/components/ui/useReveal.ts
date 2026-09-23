import { useState } from "react";

export function useReveal<T extends { ok?: boolean }>(state: T) {
  const [openedAt, setOpenedAt] = useState<T | null>(null);
  return {
    open: openedAt !== null && (openedAt === state || !state.ok),
    show: () => setOpenedAt(state),
    hide: () => setOpenedAt(null),
  };
}
