import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, IconButton } from '@/components/ui/button';
import { Alert } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { ModalDialog } from '@/components/ui/modal-dialog';
import { setRememberMe, supabase } from '@/lib/supabaseClient';

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.87c2.26-2.09 3.55-5.16 3.55-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.08 7.94-2.91l-3.87-3c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28v-3.1H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.77 0 3.35.61 4.6 1.8l3.44-3.44A11.97 11.97 0 0 0 12 0 12 12 0 0 0 1.29 6.62l3.98 3.1C6.22 6.87 8.87 4.76 12 4.76Z"
      />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.11.79-.25.79-.56v-1.96c-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.7 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.55-.29-5.23-1.28-5.23-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.18c0 .31.21.68.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export function AuthModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const emailRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const titleId = `${id}-title`;
  const errorId = `${id}-error`;
  // The dialog closes at once: exits are instant, and focus returns to the opener.
  const close = () => onOpenChange(false);

  useEffect(() => {
    if (!open) return;
    setEmail('');
    setPassword('');
    setRemember(true);
    setError(null);
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    setRememberMe(remember);

    const { error: authError } = await supabase.auth.signInWithPassword({ email, password });

    if (authError) {
      setError(authError.message);
      setSubmitting(false);
      return;
    }

    toast.success('Signed in');

    setSubmitting(false);
    close();
  }

  async function handleOAuth(provider: 'google' | 'github') {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    // sessionStorage survives the same-tab round trip to the provider.
    setRememberMe(remember);

    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: window.location.origin },
    });

    if (error) {
      setError(error.message);
      setSubmitting(false);
    }
    // On success the browser navigates to the provider's consent screen.
  }

  if (!open) return null;

  // A failed sign-in names its fields' problem; the message is read with each field.
  const invalid = error ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};

  return (
    <ModalDialog labelledBy={titleId} dismissOnOutside initialFocus={emailRef} onDismiss={close}>
      <form onSubmit={handleSubmit}>
        <header className="auth-header">
          <div>
            <span className="auth-eyebrow">Popup Account</span>
            <h2 id={titleId} className="auth-title">
              Sign in
            </h2>
          </div>
          <IconButton type="button" variant="ghost" onClick={close} aria-label="Close">
            <X size={18} />
          </IconButton>
        </header>

        <div className="oauth-buttons">
          <Button
            type="button"
            variant="outline"
            className="auth-oauth"
            onClick={() => handleOAuth('google')}
            loading={submitting}
          >
            <GoogleIcon />
            <span>Continue with Google</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="auth-oauth"
            onClick={() => handleOAuth('github')}
            loading={submitting}
          >
            <GitHubIcon />
            <span>Continue with GitHub</span>
          </Button>
        </div>

        <div className="auth-divider" aria-hidden="true">
          <span>or continue with email</span>
        </div>

        <div className="auth-body">
          <label className="auth-field">
            <span className="auth-label">Email</span>
            <Input
              ref={emailRef}
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              placeholder="you@example.com"
              onChange={(e) => setEmail(e.target.value)}
              {...invalid}
            />
          </label>
          <label className="auth-field">
            <span className="auth-label">Password</span>
            <Input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              minLength={6}
              value={password}
              placeholder="••••••••"
              onChange={(e) => setPassword(e.target.value)}
              {...invalid}
            />
          </label>
          <label className="auth-remember">
            <input
              type="checkbox"
              name="remember"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>Keep me signed in</span>
          </label>
          {error && (
            <Alert tone="error" id={errorId}>
              {error}
            </Alert>
          )}
          <Button type="submit" className="auth-submit-layout" loading={submitting}>
            {submitting ? 'Please wait…' : 'Sign in'}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}
