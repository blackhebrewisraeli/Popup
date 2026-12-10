import { StrictMode, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ModalDialog, type DismissReason } from '@/components/ui/modal-dialog';

afterEach(cleanup);

/** A press that starts at one point and is released at another, as the browser reports it. */
function press(dialog: HTMLElement, down: [number, number], up: [number, number] = down) {
  const at = ([clientX, clientY]: [number, number]) => ({ bubbles: true, clientX, clientY });
  dialog.dispatchEvent(new MouseEvent('pointerdown', at(down)));
  dialog.dispatchEvent(new MouseEvent('click', at(up)));
}

/** The dialog's own box; a press outside it lands on the scrim (::backdrop). */
function placeBox(dialog: HTMLElement) {
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    top: 100,
    right: 300,
    bottom: 300,
    width: 200,
    height: 200,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  });
}

function Harness({
  dismissOnOutside = true,
  busy = false,
  onDismiss = () => {},
}: Readonly<{
  dismissOnOutside?: boolean;
  busy?: boolean;
  onDismiss?: (r: DismissReason) => void;
}>) {
  const [open, setOpen] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <ModalDialog
          labelledBy="t"
          describedBy="d"
          dismissOnOutside={dismissOnOutside}
          initialFocus={fieldRef}
          onDismiss={(reason) => {
            onDismiss(reason);
            setOpen(false);
          }}
        >
          <h2 id="t">Title</h2>
          <p id="d">Description</p>
          <button type="button">First</button>
          <input ref={fieldRef} aria-label="Field" />
          <button type="button" aria-busy={busy}>
            Last
          </button>
        </ModalDialog>
      )}
    </>
  );
}

function openHarness(props: Parameters<typeof Harness>[0] = {}) {
  render(<Harness {...props} />);
  const opener = screen.getByRole('button', { name: 'Open' });
  opener.focus();
  fireEvent.click(opener);
  return { opener, dialog: screen.getByRole('dialog', { name: 'Title' }) };
}

describe('ModalDialog', () => {
  it('opens modally with its name and description, and focuses the requested control', () => {
    const { dialog } = openHarness();
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toHaveAccessibleDescription('Description');
    expect(dialog.parentElement).toBe(document.body);
    expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('dismisses on Escape and returns focus to the opener', () => {
    const onDismiss = vi.fn();
    const { opener } = openHarness({ onDismiss });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Field' }), { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledWith('escape');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
  });

  it('leaves an Escape that a control inside already handled', () => {
    const onDismiss = vi.fn();
    openHarness({ onDismiss });
    const field = screen.getByRole('textbox', { name: 'Field' });
    field.addEventListener('keydown', (event) => event.preventDefault());
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("answers the browser's close request instead of letting it close the dialog", () => {
    const onDismiss = vi.fn();
    const { dialog } = openHarness({ onDismiss });
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(onDismiss).toHaveBeenCalledWith('escape');
  });

  it('stays open when React re-runs its effect, though the first close event arrives late', async () => {
    const onDismiss = vi.fn();
    render(
      <StrictMode>
        <Harness onDismiss={onDismiss} />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(screen.getByRole('dialog', { name: 'Title' })).toHaveAttribute('open');
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('treats a close the browser made on its own as a dismissal', async () => {
    const onDismiss = vi.fn();
    const { dialog, opener } = openHarness({ onDismiss });
    (dialog as HTMLDialogElement).close();
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    expect(onDismiss).toHaveBeenCalledWith('escape');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('wraps Tab and Shift+Tab inside the dialog', () => {
    openHarness();
    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('dismisses on a press on the scrim, but not on a drag that ends there', () => {
    const onDismiss = vi.fn();
    const { dialog } = openHarness({ onDismiss });
    placeBox(dialog);
    press(dialog, [150, 150], [20, 20]);
    expect(onDismiss).not.toHaveBeenCalled();
    press(dialog, [20, 20]);
    expect(onDismiss).toHaveBeenCalledWith('outside');
  });

  it('keeps the dialog open on a scrim press when its policy says so or an action is busy', () => {
    const onDismiss = vi.fn();
    const first = openHarness({ onDismiss, dismissOnOutside: false });
    placeBox(first.dialog);
    press(first.dialog, [20, 20]);
    cleanup();
    const second = openHarness({ onDismiss, busy: true });
    placeBox(second.dialog);
    press(second.dialog, [20, 20]);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('lets only an inner dialog opened from the outer one answer, and holds the scroll lock until both close', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    function Nested() {
      const [innerOpen, setInnerOpen] = useState(false);
      return (
        <ModalDialog label="Outer" dismissOnOutside onDismiss={outer}>
          <button type="button" onClick={() => setInnerOpen(true)}>
            Open inner
          </button>
          {innerOpen && (
            <ModalDialog
              label="Inner"
              dismissOnOutside
              onDismiss={(reason) => {
                inner(reason);
                setInnerOpen(false);
              }}
            >
              <button type="button">Inner action</button>
            </ModalDialog>
          )}
        </ModalDialog>
      );
    }
    document.body.style.overflow = 'scroll';
    const { unmount } = render(<Nested />);
    const openInner = screen.getByRole('button', { name: 'Open inner' });
    expect(openInner).toHaveFocus();
    fireEvent.click(openInner);
    const innerAction = screen.getByRole('button', { name: 'Inner action' });
    expect(innerAction).toHaveFocus();
    fireEvent.keyDown(innerAction, { key: 'Tab' });
    expect(innerAction).toHaveFocus();
    fireEvent.keyDown(innerAction, { key: 'Escape' });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeInTheDocument();
    expect(openInner).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(openInner, { key: 'Escape' });
    expect(outer).toHaveBeenCalledWith('escape');
    unmount();
    expect(document.body.style.overflow).toBe('scroll');
    document.body.style.overflow = '';
  });

  it('survives an opener that is gone by the time it closes, and prefers a stated return target', () => {
    const target = document.createElement('button');
    document.body.append(target);
    const gone = document.createElement('button');
    document.body.append(gone);
    gone.focus();
    const first = render(
      <ModalDialog label="Gone" dismissOnOutside={false} onDismiss={() => {}}>
        <button type="button">Only</button>
      </ModalDialog>,
    );
    gone.remove();
    expect(() => first.unmount()).not.toThrow();
    expect(document.activeElement).not.toBe(gone);

    const returnFocus = vi.fn(() => target.focus());
    const second = render(
      <ModalDialog
        label="Back"
        dismissOnOutside={false}
        onDismiss={() => {}}
        returnFocus={returnFocus}
      >
        <button type="button">Only</button>
      </ModalDialog>,
    );
    second.unmount();
    expect(returnFocus).toHaveBeenCalledTimes(1);
    expect(target).toHaveFocus();
    target.remove();
  });

  it('keeps one open dialog across re-renders of its owner', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
    function Ticker() {
      const [n, setN] = useState(0);
      return (
        <ModalDialog label="Ticking" dismissOnOutside onDismiss={() => {}}>
          <button type="button" onClick={() => setN(n + 1)}>
            Tick {n}
          </button>
        </ModalDialog>
      );
    }
    render(<Ticker />);
    act(() => screen.getByRole('button', { name: 'Tick 0' }).click());
    expect(screen.getByRole('button', { name: 'Tick 1' })).toHaveFocus();
    expect(showModal).toHaveBeenCalledTimes(1);
    showModal.mockRestore();
  });
});
