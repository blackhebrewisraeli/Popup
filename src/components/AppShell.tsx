import { Link } from '@tanstack/react-router';
import { BookOpen, Search } from 'lucide-react';
import { useEffect, useRef, type FocusEventHandler, type RefObject } from 'react';
import { cn } from '@/lib/utils';

type Destination = 'research' | 'journal';

const HEADER_NAV_MEDIA =
  '(min-width: 768px), (min-width: 480px) and (max-width: 767px) and (max-height: 500px)';

function DestinationLink({
  destination,
  active,
  placement,
  linkRef,
  onFocus,
}: Readonly<{
  destination: Destination;
  active: boolean;
  placement: 'header' | 'bottom';
  linkRef: RefObject<HTMLAnchorElement | null>;
  onFocus: FocusEventHandler<HTMLAnchorElement>;
}>) {
  const research = destination === 'research';
  const Icon = research ? Search : BookOpen;
  return (
    <Link
      ref={linkRef}
      to={research ? '/' : '/account'}
      aria-current={active ? 'page' : undefined}
      data-destination={destination}
      className={cn('workspace-nav__link', `workspace-nav__link--${placement}`)}
      onFocus={onFocus}
    >
      {placement === 'bottom' && <Icon aria-hidden="true" />}
      <span>{research ? 'Research' : 'Journal'}</span>
    </Link>
  );
}

/** The viewport chooses a placement; rotation moves focus to the same visible destination. */
export function WorkspaceNavigation({ onJournal }: Readonly<{ onJournal: boolean }>) {
  const researchHeader = useRef<HTMLAnchorElement>(null);
  const journalHeader = useRef<HTMLAnchorElement>(null);
  const researchBottom = useRef<HTMLAnchorElement>(null);
  const journalBottom = useRef<HTMLAnchorElement>(null);
  const lastFocused = useRef<Destination | null>(null);

  useEffect(() => {
    const media = window.matchMedia(HEADER_NAV_MEDIA);
    const transferFocus = () => {
      const focused = document.activeElement;
      const focusedDestination =
        focused === researchHeader.current || focused === researchBottom.current
          ? 'research'
          : focused === journalHeader.current || focused === journalBottom.current
            ? 'journal'
            : null;
      const destination = focusedDestination ?? lastFocused.current;
      if (!destination) return;
      const target =
        destination === 'research'
          ? media.matches
            ? researchHeader.current
            : researchBottom.current
          : media.matches
            ? journalHeader.current
            : journalBottom.current;
      requestAnimationFrame(() => target?.focus());
    };
    const clearRememberedFocus = (event: FocusEvent) => {
      const target = event.target;
      if (
        target !== researchHeader.current &&
        target !== researchBottom.current &&
        target !== journalHeader.current &&
        target !== journalBottom.current
      ) {
        lastFocused.current = null;
      }
    };
    media.addEventListener('change', transferFocus);
    document.addEventListener('focusin', clearRememberedFocus);
    return () => {
      media.removeEventListener('change', transferFocus);
      document.removeEventListener('focusin', clearRememberedFocus);
    };
  }, []);

  const links = (placement: 'header' | 'bottom') => (
    <>
      <DestinationLink
        destination="research"
        active={!onJournal}
        placement={placement}
        linkRef={placement === 'header' ? researchHeader : researchBottom}
        onFocus={() => {
          lastFocused.current = 'research';
        }}
      />
      <DestinationLink
        destination="journal"
        active={onJournal}
        placement={placement}
        linkRef={placement === 'header' ? journalHeader : journalBottom}
        onFocus={() => {
          lastFocused.current = 'journal';
        }}
      />
    </>
  );

  return (
    <>
      <nav aria-label="Workspace" className="workspace-nav workspace-nav--header">
        {links('header')}
      </nav>
      <nav aria-label="Workspace" className="workspace-nav workspace-nav--bottom">
        <div className="workspace-nav__bottom-inner">{links('bottom')}</div>
      </nav>
    </>
  );
}
