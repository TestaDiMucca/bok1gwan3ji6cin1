import { useLocation, useNavigate, useSearchParams } from 'react-router';

/** Read and update one tab selection while preserving other URL state. */
export function useUrlTab<Key extends string>(
  key: string,
  fallback: Key | undefined,
  options?: readonly { id: Key; disabled?: boolean }[],
) {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const requested = params.get(key);
  const selected = options
    ? (options.find((option) => option.id === requested && !option.disabled)?.id ??
      (fallback === undefined ||
      options.some((option) => option.id === fallback && !option.disabled)
        ? fallback
        : options.find((option) => !option.disabled)?.id))
    : ((requested as Key | null) ?? fallback);

  function select(
    id: Key,
    update?: (params: URLSearchParams) => void,
    pathname = location.pathname,
  ) {
    if (options && !options.some((option) => option.id === id && !option.disabled)) return;
    const next = new URLSearchParams(params);
    next.set(key, id);
    update?.(next);
    if (pathname !== location.pathname || next.toString() !== params.toString())
      void navigate({ pathname, search: `?${next}`, hash: location.hash });
  }
  return [selected, select] as const;
}
