import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthModal } from '@/components/AuthModal';
import { supabase } from '@/lib/supabaseClient';

vi.mock('@/lib/supabaseClient', () => ({
  setRememberMe: vi.fn(),
  supabase: {
    auth: {
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      signInWithOAuth: vi.fn(),
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AuthModal', () => {
  it('keeps OAuth prominent and uses one compact primary action for the email form', () => {
    const { container } = render(<AuthModal open onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Sign in' });

    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue with GitHub' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveClass('control-field');
    expect(screen.getByLabelText('Password')).toHaveClass('control-field');
    expect(screen.getByRole('checkbox', { name: 'Keep me signed in' })).toBeChecked();
    expect(dialog.querySelector('button[type="submit"]')).toHaveClass('control-button--primary');
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(dialog.querySelector('.auth-body')?.lastElementChild).toHaveClass('auth-submit-layout');
    expect(container).toBeEmptyDOMElement();
  });

  it('opens as a modal dialog with focus in the email field, and returns focus when dismissed', () => {
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open sign-in
          </button>
          {open && <AuthModal open onOpenChange={setOpen} />}
        </>
      );
    }
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Open sign-in' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Sign in' });
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(screen.getByRole('heading', { level: 2, name: 'Sign in' })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByLabelText('Email'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('names a failed sign-in in an alert that both fields describe, and stays open', async () => {
    vi.mocked(supabase.auth.signInWithPassword).mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Invalid login credentials' },
    } as never);
    const onOpenChange = vi.fn();
    render(<AuthModal open onOpenChange={onOpenChange} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'test@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'synthetic' } });
    await act(async () => {
      fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Invalid login credentials');
    for (const field of [screen.getByLabelText('Email'), screen.getByLabelText('Password')]) {
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field).toHaveAccessibleDescription('Invalid login credentials');
    }
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('keeps a pending sign-in open on a scrim press and sends it once', async () => {
    let finish: (value: unknown) => void = () => {};
    vi.mocked(supabase.auth.signInWithPassword).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)) as never,
    );
    const onOpenChange = vi.fn();
    render(<AuthModal open onOpenChange={onOpenChange} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'test@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'synthetic' } });
    const form = screen.getByLabelText('Email').closest('form')!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Please wait…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );

    const dialog = screen.getByRole('dialog', { name: 'Sign in' });
    // jsdom lays nothing out: the dialog's box is empty, so (10, 10) lies on the scrim.
    dialog.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }),
    );
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => finish({ data: { user: null, session: null }, error: { message: 'x' } }));
  });
});
