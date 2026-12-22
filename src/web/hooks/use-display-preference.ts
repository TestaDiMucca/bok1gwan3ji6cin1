import { useState } from 'react';

export function useDisplayPreference<T extends string>(
  key: string,
  options: readonly T[],
  fallback: T,
) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return options.find((option) => option === saved) ?? fallback;
    } catch {
      return fallback;
    }
  });
  function update(next: T) {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Storage may be unavailable. */
    }
  }
  return [value, update] as const;
}
