import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceNavigation } from '@/components/AppShell';
import { ThemeToggle } from '@/components/ThemeToggle';

const themeState = vi.hoisted(() => ({
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: vi.fn(),
}));

vi.mock('next-themes', () => ({ useTheme: () => themeState }));
vi.mock('@tanstack/react-router', async () => {
  const React = await import('react');
  return {
    Link: React.forwardRef<
      HTMLAnchorElement,
      React.AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }
    >(function TestLink({ to, children, ...props }, ref) {
      return React.createElement('a', { ref, href: to, ...props }, children);
    }),
  };
});

afterEach(() => {
  themeState.theme = 'system';
  themeState.resolvedTheme = 'light';
  themeState.setTheme.mockReset();
  vi.restoreAllMocks();
});

function mockHeaderNavigationMedia(initial = false) {
  let matches = initial;
  const listeners = new Set<() => void>();
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        get matches() {
          return matches;
        },
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  return {
    listeners,
    setMatches(next: boolean) {
      matches = next;
      listeners.forEach((listener) => listener());
    },
  };
}

describe('application shell', () => {
  it('keeps the same two named destinations and current route in both placements', () => {
    const { container } = render(<WorkspaceNavigation onJournal={false} />);
    const navs = screen.getAllByRole('navigation', { name: 'Workspace' });
    expect(navs).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Research' })).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Journal' })).toHaveLength(2);
    expect(
      container.querySelectorAll('[data-destination="research"][aria-current="page"]'),
    ).toHaveLength(2);
    expect(container.querySelector('[data-destination="journal"][aria-current]')).toBeNull();
  });

  it.each([
    { destination: 'research', onJournal: false },
    { destination: 'journal', onJournal: true },
  ] as const)(
    'hands $destination focus between bottom and header navigation in both directions',
    async ({ destination, onJournal }) => {
      const media = mockHeaderNavigationMedia();
      const { container, unmount } = render(<WorkspaceNavigation onJournal={onJournal} />);
      const bottom = container.querySelector<HTMLAnchorElement>(
        `.workspace-nav--bottom [data-destination="${destination}"]`,
      )!;
      const header = container.querySelector<HTMLAnchorElement>(
        `.workspace-nav--header [data-destination="${destination}"]`,
      )!;
      expect(bottom).toHaveAttribute('aria-current', 'page');
      expect(header).toHaveAttribute('aria-current', 'page');

      bottom.focus();
      media.setMatches(true);
      await waitFor(() => expect(header).toHaveFocus());

      media.setMatches(false);
      await waitFor(() => expect(bottom).toHaveFocus());

      unmount();
      expect(media.listeners).toHaveLength(0);
    },
  );

  it('does not steal focus after focus leaves workspace navigation', async () => {
    const media = mockHeaderNavigationMedia();
    const { container } = render(
      <>
        <WorkspaceNavigation onJournal={false} />
        <button type="button">Outside navigation</button>
      </>,
    );
    container
      .querySelector<HTMLAnchorElement>('.workspace-nav--bottom [data-destination="research"]')!
      .focus();
    const outside = screen.getByRole('button', { name: 'Outside navigation' });
    outside.focus();

    media.setMatches(true);
    await waitFor(() => expect(outside).toHaveFocus());
  });

  it('offers a keyboard radio menu, reports System separately from its effective theme, and returns focus', async () => {
    render(<ThemeToggle />);
    const trigger = await screen.findByRole('button', {
      name: 'Theme preference: System (Light)',
    });
    fireEvent.click(trigger);
    const system = screen.getByRole('menuitemradio', { name: /System/ });
    const light = screen.getByRole('menuitemradio', { name: 'Light' });
    const dark = screen.getByRole('menuitemradio', { name: 'Dark' });
    expect(system).toHaveAttribute('aria-checked', 'true');
    expect(system).toHaveTextContent('Effective theme: Light');
    expect(system).toHaveFocus();

    fireEvent.keyDown(system, { key: 'ArrowDown' });
    expect(light).toHaveFocus();
    fireEvent.keyDown(light, { key: 'ArrowDown' });
    expect(dark).toHaveFocus();
    fireEvent.click(dark);
    expect(themeState.setTheme).toHaveBeenCalledWith('dark');
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('supports reverse, boundary, and Tab keyboard navigation', async () => {
    render(<ThemeToggle />);
    const trigger = await screen.findByRole('button', {
      name: 'Theme preference: System (Light)',
    });
    fireEvent.click(trigger);
    const system = screen.getByRole('menuitemradio', { name: /System/ });
    const dark = screen.getByRole('menuitemradio', { name: 'Dark' });

    fireEvent.keyDown(system, { key: 'ArrowUp' });
    expect(dark).toHaveFocus();
    fireEvent.keyDown(dark, { key: 'Home' });
    expect(system).toHaveFocus();
    fireEvent.keyDown(system, { key: 'End' });
    expect(dark).toHaveFocus();
    fireEvent.keyDown(dark, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps inside pointer interactions open and dismisses on an outside pointerdown', async () => {
    render(<ThemeToggle />);
    const trigger = await screen.findByRole('button', {
      name: 'Theme preference: System (Light)',
    });
    fireEvent.click(trigger);
    fireEvent.pointerDown(screen.getByRole('menuitemradio', { name: 'Light' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('lets the SVG inside an open theme trigger close the menu normally', async () => {
    render(<ThemeToggle />);
    const trigger = await screen.findByRole('button', {
      name: 'Theme preference: System (Light)',
    });
    fireEvent.click(trigger);
    const icon = trigger.querySelector('svg')!;

    fireEvent.pointerDown(icon);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.click(icon);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('focuses the stored Dark choice and reports the effective Dark theme', async () => {
    themeState.theme = 'dark';
    themeState.resolvedTheme = 'dark';
    render(<ThemeToggle />);
    const trigger = await screen.findByRole('button', { name: 'Theme preference: Dark' });
    fireEvent.click(trigger);
    const dark = screen.getByRole('menuitemradio', { name: 'Dark' });
    expect(dark).toHaveAttribute('aria-checked', 'true');
    expect(dark).toHaveFocus();
  });
});
