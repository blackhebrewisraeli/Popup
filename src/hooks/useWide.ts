import { useSyncExternalStore } from 'react';

/** Wide enough for evidence to sit beside its list (DESIGN.md §3.3: the 1024px threshold). */
export const WIDE = '(min-width: 1024px)';

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** False on the server and wherever matchMedia says so: there a sheet carries the evidence. */
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}
