import { useSyncExternalStore } from "react";

const query = "(max-width: 1279.98px)";

function subscribe(notify: () => void) {
  const list = window.matchMedia(query);
  list.addEventListener("change", notify);
  return () => list.removeEventListener("change", notify);
}

export function useNarrow() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
