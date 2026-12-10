import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Alert, LoadingState, TableSkeleton } from '@/components/ui/feedback';

afterEach(cleanup);

describe('Shared state patterns', () => {
  it('announces an error at once, other notices politely, and a standing note not at all', () => {
    render(
      <>
        <Alert tone="error" id="failure">
          Refresh failed.
        </Alert>
        <Alert tone="warning">Partial batch.</Alert>
        <Alert tone="error" announce={false}>
          Today’s attempt failed.
        </Alert>
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Refresh failed.');
    expect(screen.getByRole('alert')).toHaveAttribute('id', 'failure');
    expect(screen.getByRole('status')).toHaveTextContent('Partial batch.');
    expect(screen.getByRole('note')).toHaveTextContent('Today’s attempt failed.');
  });

  it('names loading in a polite status that is not itself busy', () => {
    render(<LoadingState>Loading daily candidates…</LoadingState>);
    const status = screen.getByRole('status');
    expect(status.tagName).toBe('OUTPUT');
    expect(status).toHaveTextContent('Loading daily candidates…');
    expect(status).not.toHaveAttribute('aria-busy');
  });

  it('holds a table’s rows silently and shows no figures', () => {
    const { container } = render(<TableSkeleton rows={3} />);
    const skeleton = container.firstElementChild!;
    expect(skeleton).toHaveAttribute('aria-hidden', 'true');
    expect(skeleton.children).toHaveLength(4);
    expect(skeleton).toHaveTextContent(/^$/);
  });
});
