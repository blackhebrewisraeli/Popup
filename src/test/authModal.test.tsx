import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthModal } from '@/components/AuthModal';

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

afterEach(cleanup);

describe('AuthModal', () => {
  it('keeps OAuth prominent and uses one compact primary action for the email form', () => {
    const { container } = render(<AuthModal open onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Popup account' });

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
});
