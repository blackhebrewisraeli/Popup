import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route as RootRoute } from '@/routes/__root';

describe('root error page', () => {
  afterEach(() => vi.restoreAllMocks());

  function renderFailingPage() {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const attempts = { count: 0 };
    const root = createRootRoute({
      component: Outlet,
      errorComponent: RootRoute.options.errorComponent,
    });
    const home = createRoute({ getParentRoute: () => root, path: '/', component: () => 'Home' });
    const failing = createRoute({
      getParentRoute: () => root,
      path: '/failing',
      component: () => {
        attempts.count += 1;
        throw new Error('Synthetic render failure');
      },
    });
    const router = createRouter({
      routeTree: root.addChildren([home, failing]),
      history: createMemoryHistory({ initialEntries: ['/failing'] }),
    });
    render(<RouterProvider router={router} />);
    return { router, attempts };
  }

  it('renders both recovery actions when a page fails', async () => {
    renderFailingPage();
    expect(await screen.findByRole('heading', { name: "This page didn't load" })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveClass(
      'control-button--primary',
    );
    const home = screen.getByRole('link', { name: 'Go home' });
    expect(home).toHaveAttribute('href', '/');
    expect(home).toHaveClass('control-button', 'control-button--outline');
  });

  it('retries the failed page with Try again', async () => {
    const { attempts } = renderFailingPage();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    const before = attempts.count;
    await act(async () => fireEvent.click(retry));
    expect(attempts.count).toBeGreaterThan(before);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible();
  });

  it('navigates home with Go home', async () => {
    const { router } = renderFailingPage();
    await act(async () => fireEvent.click(await screen.findByRole('link', { name: 'Go home' })));
    expect(await screen.findByText('Home')).toBeVisible();
    expect(router.state.location.pathname).toBe('/');
  });
});
