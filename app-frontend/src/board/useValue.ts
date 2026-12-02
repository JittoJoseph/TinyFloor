import { react, type Signal } from "@tldraw/state";
import { useCallback, useSyncExternalStore } from "react";

/** A signal's value in a component, which re-renders when it changes. */
export function useValue<T>(signal: Signal<T>): T {
  const subscribe = useCallback(
    (onChange: () => void) => {
      let first = true;
      return react("useValue", () => {
        signal.get();
        if (first) first = false;
        else onChange();
      });
    },
    [signal],
  );
  return useSyncExternalStore(subscribe, () => signal.get(), () => signal.get());
}
