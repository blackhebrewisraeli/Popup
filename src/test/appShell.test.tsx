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
});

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

  it('hands focus from bottom navigation to the matching header destination on rotation', async () => {
    let matches = false;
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
    const { container } = render(<WorkspaceNavigation onJournal={false} />);
    const bottomResearch = container.querySelector<HTMLAnchorElement>(
      '.workspace-nav--bottom [data-destination="research"]',
    )!;
    const headerResearch = container.querySelector<HTMLAnchorElement>(
      '.workspace-nav--header [data-destination="research"]',
    )!;
    bottomResearch.focus();
    matches = true;
    listeners.forEach((listener) => listener());
    await waitFor(() => expect(headerResearch).toHaveFocus());
    vi.restoreAllMocks();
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
});
