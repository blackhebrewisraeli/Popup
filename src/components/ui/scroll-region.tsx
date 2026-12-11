import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A wide table's sideways scroll container. While, and only while, the table actually overflows,
 * it becomes a keyboard-focusable region named "… (scrolls sideways)" (DESIGN.md §3.4, §5). The
 * element never changes, so the rows inside keep their focus and state when it starts or stops
 * overflowing.
 */
export function ScrollRegion({
  label,
  className,
  hint,
  children,
}: Readonly<{
  label: string;
  className?: string;
  /** Visible text shown below the region while, and only while, it overflows. */
  hint?: string;
  children: ReactNode;
}>) {
  const ref = useRef<HTMLElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const check = () => setOverflows(element.scrollWidth > element.clientWidth + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <section
        ref={ref}
        className={className}
        aria-label={overflows ? `${label} (scrolls sideways)` : undefined}
        tabIndex={overflows ? 0 : undefined} // NOSONAR(S6845): only while it scrolls, so the keyboard can scroll it
      >
        {children}
      </section>
      {hint && overflows && (
        <p className="scroll-hint" aria-hidden="true">
          {hint}
        </p>
      )}
    </>
  );
}
