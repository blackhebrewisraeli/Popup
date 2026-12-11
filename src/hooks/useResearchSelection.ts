import { createContext, useContext, type KeyboardEvent } from 'react';

/** The pair selected in Research, shared by Daily candidates and Model Evidence (DESIGN.md §3.3). */
export interface ResearchSelection {
  /** A Binance Spot symbol such as BTCUSDT, or null. */
  selected: string | null;
  /** At least 1024px: the evidence sits beside the list; below, a sheet carries it. */
  wide: boolean;
  /** The evidence panel's id while it is on screen, for the rows' aria-controls. */
  panelId: string | null;
  select: (symbol: string, opener: HTMLElement | null) => void;
}

export const ResearchSelectionContext = createContext<ResearchSelection | null>(null);

/** Null outside Research's shared evidence: a saved scan file keeps its own. */
export function useResearchSelection(): ResearchSelection | null {
  return useContext(ResearchSelectionContext);
}

/** "BTCUSDT" → "BTC/USDT": base asset first, then the quote market. */
export function pairLabel(symbol: string): string {
  return symbol.endsWith('USDT') ? `${symbol.slice(0, -4)}/USDT` : symbol;
}

const STEP: Record<string, (at: number, last: number) => number> = {
  ArrowDown: (at) => at + 1,
  ArrowUp: (at) => at - 1,
  Home: () => 0,
  End: (_, last) => last,
};

/**
 * Up, Down, Home and End move the one tab stop between a list's row buttons (DESIGN.md §5), so a
 * review needs no Tab per row. Moving focus never selects: Enter or Space does.
 */
export function moveRowFocus(
  event: KeyboardEvent<HTMLElement>,
  list: string,
  rowButton: string,
): void {
  const step = STEP[event.key];
  if (!step) return;
  const current = event.currentTarget;
  const rows = [...(current.closest(list)?.querySelectorAll<HTMLElement>(rowButton) ?? [])];
  const next = rows[step(rows.indexOf(current), rows.length - 1)];
  if (!next) return;
  event.preventDefault();
  current.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
}
