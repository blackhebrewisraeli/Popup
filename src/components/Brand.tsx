import { cn } from '@/lib/utils';

// Approved R3 artwork. The path data is copied verbatim from the canonical masters in
// docs/branding/logo/ (checksums in docs/branding/BRAND.md §12); never edit it here.
const HEAD = 'M12 3H28.5A10.5 10.5 0 0 1 28.5 24H21V21L12 24ZM21 9H25.5A4.5 4.5 0 0 1 25.5 18H21Z';
const STEM = 'M7.5 28.662L16.5 25.662V45H7.5Z';
const STEM_SMALL = 'M6 30L15 27V45H6Z';
const WORDMARK =
  'M52.5 53.873L60.072 53.873L60.072 40.682C61.787 43.817 65.277 45.71 69.3 45.71C78.292 45.71 82.787 38.315 82.787 29.206C82.787 20.096 78.351 12.701 69.359 12.701C65.159 12.701 61.728 14.594 59.894 18.144L59.776 13.411L52.5 13.411ZM67.525 39.558C62.852 39.558 60.072 36.068 60.072 29.206C60.072 22.344 62.911 18.854 67.525 18.854C72.139 18.854 74.92 22.699 74.92 29.206C74.92 35.713 72.139 39.558 67.525 39.558ZM100.001 45.71C109.348 45.71 115.5 39.203 115.5 29.206C115.5 19.208 109.348 12.701 100.001 12.701C90.596 12.701 84.444 19.208 84.444 29.206C84.444 39.203 90.596 45.71 100.001 45.71ZM100.001 39.558C95.092 39.558 92.311 35.772 92.311 29.206C92.311 22.699 95.092 18.854 100.001 18.854C104.852 18.854 107.632 22.699 107.632 29.206C107.632 35.772 104.852 39.558 100.001 39.558ZM118.99 53.873L126.562 53.873L126.562 40.682C128.277 43.817 131.768 45.71 135.79 45.71C144.782 45.71 149.277 38.315 149.277 29.206C149.277 20.096 144.841 12.701 135.849 12.701C131.649 12.701 128.218 14.594 126.385 18.144L126.266 13.411L118.99 13.411ZM134.015 39.558C129.342 39.558 126.562 36.068 126.562 29.206C126.562 22.344 129.401 18.854 134.015 18.854C138.63 18.854 141.41 22.699 141.41 29.206C141.41 35.713 138.63 39.558 134.015 39.558ZM163.179 45.71C167.793 45.71 171.046 43.699 172.703 39.854L172.821 45L179.742 45L179.742 13.411L172.17 13.411L172.17 31.572C172.17 36.777 169.804 39.558 165.723 39.558C162.055 39.558 160.339 37.192 160.339 31.868L160.339 13.411L152.768 13.411L152.768 33.761C152.768 41.273 156.731 45.71 163.179 45.71ZM185.717 53.873L193.289 53.873L193.289 40.682C195.004 43.817 198.494 45.71 202.517 45.71C211.508 45.71 216.004 38.315 216.004 29.206C216.004 20.096 211.568 12.701 202.576 12.701C198.376 12.701 194.945 14.594 193.111 18.144L192.993 13.411L185.717 13.411ZM200.742 39.558C196.069 39.558 193.289 36.068 193.289 29.206C193.289 22.344 196.128 18.854 200.742 18.854C205.356 18.854 208.137 22.699 208.137 29.206C208.137 35.713 205.356 39.558 200.742 39.558Z';
const PERIOD = 'M218.252 45L226.889 45L226.889 36.718L218.252 36.718Z';
const LOCKUP_VIEWBOX = '7.5 3 219.389 50.873';
// Minimum lockup size: the symbol's glyph (42 units) at 32 px.
const LOCKUP_WIDTH = 167.15;
const LOCKUP_HEIGHT = 38.76;

/** The standalone symbol. Below 32 px it uses the small-size master (BRAND.md §7). */
export function PopupSymbol({
  size = 32,
  className,
}: Readonly<{ size?: number; className?: string }>) {
  return (
    <svg
      className={cn('brand-symbol', className)}
      viewBox="0 0 48 48"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path className="brand-ink" d={size < 32 ? STEM_SMALL : STEM} />
      <path className="brand-accent" fillRule="evenodd" d={HEAD} />
    </svg>
  );
}

/**
 * The outlined lockup at its minimum size, with the standalone symbol for places where that size
 * does not fit (the compact header). Named "Popup" for assistive technology.
 */
export function BrandLogo({ className }: Readonly<{ className?: string }>) {
  return (
    <span className={cn('brand-logo', className)} role="img" aria-label="Popup">
      <svg
        className="brand-lockup"
        viewBox={LOCKUP_VIEWBOX}
        width={LOCKUP_WIDTH}
        height={LOCKUP_HEIGHT}
        aria-hidden="true"
        focusable="false"
      >
        <path className="brand-ink" d={STEM} />
        <path className="brand-accent" fillRule="evenodd" d={HEAD} />
        <path className="brand-ink" d={WORDMARK} />
        <path className="brand-accent" d={PERIOD} />
      </svg>
      <PopupSymbol className="brand-compact" />
    </span>
  );
}
