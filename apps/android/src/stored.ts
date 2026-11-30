import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef, useState } from "react";

/** useState that survives restarts. `ready` is false until the saved value loads. */
export function useStored<T>(key: string, initial: T): [T, (v: T | ((old: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [ready, setReady] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(`sathi:${key}`)
      .then((raw) => raw !== null && setValue(withDefaults(initial, JSON.parse(raw) as T)))
      .catch(() => {})
      .finally(() => {
        loaded.current = true;
        setReady(true);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (loaded.current) AsyncStorage.setItem(`sathi:${key}`, JSON.stringify(value)).catch(() => {});
  }, [key, value]);

  return [value, setValue, ready];
}

/** Saved settings win, but settings added in a later version keep their default. */
function withDefaults<T>(initial: T, saved: T): T {
  const isObj = (x: unknown) => x !== null && typeof x === "object" && !Array.isArray(x);
  return isObj(initial) && isObj(saved) ? { ...initial, ...saved } : saved;
}
