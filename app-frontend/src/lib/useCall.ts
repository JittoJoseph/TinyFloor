"use client";

import { useRef, useSyncExternalStore } from "react";
import { callManager, type CallSnapshot } from "./CallManager";

/** The named parts of the call's state; re-renders only when one of them changes. */
export function useCall<K extends keyof CallSnapshot>(...keys: K[]): Pick<CallSnapshot, K> {
  const picked = useRef<Pick<CallSnapshot, K> | null>(null);
  const pick = (snap: CallSnapshot) => {
    const last = picked.current;
    if (last && keys.every((key) => last[key] === snap[key])) return last;
    const next = {} as Pick<CallSnapshot, K>;
    for (const key of keys) next[key] = snap[key];
    picked.current = next;
    return next;
  };
  return useSyncExternalStore(
    callManager.subscribe,
    () => pick(callManager.getSnapshot()),
    () => pick(callManager.getServerSnapshot()),
  );
}
