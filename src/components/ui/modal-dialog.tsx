import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { containDialogTab, firstTabbable } from '@/lib/dialogFocus';
import { cn } from '@/lib/utils';

export type DismissReason = 'escape' | 'outside';

type Name = { label: string; labelledBy?: never } | { labelledBy: string; label?: never };

export type ModalDialogProps = Name & {
  /**
   * Escape, the browser's own close request (Android back) and, when allowed, a press on the
   * scrim. The owner unmounts the dialog in response; a dismissal never submits or confirms.
   */
  onDismiss: (reason: DismissReason) => void;
  /**
   * The outside-interaction policy, stated by every use. Even when true, a press on the scrim is
   * ignored while an action inside is busy, so it cannot hide a pending request.
   */
  dismissOnOutside: boolean;
  describedBy?: string;
  /** Receives focus on open; otherwise the first tabbable control, then the dialog itself. */
  initialFocus?: RefObject<HTMLElement | null>;
  /**
   * Where focus goes on close. By default the control that had focus when the dialog opened,
   * if it is still connected and focusable; otherwise the browser decides.
   */
  returnFocus?: () => void;
  /** `sheet` carries long, scrolling content such as evidence; `dialog` a short form or decision. */
  variant?: 'dialog' | 'sheet';
  className?: string;
  children: ReactNode;
};

/**
 * Open dialogs, innermost last: only the top one answers Escape, Tab and the scrim.
 * ponytail: the order is opening order, so an inner dialog must open from an action inside its
 * outer one, not in the same render; order by React depth if simultaneous nesting is ever needed.
 */
const stack: HTMLDialogElement[] = [];
let locks = 0;
let savedOverflow = '';

function lockScroll() {
  if (locks++ === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
}

function unlockScroll() {
  if (--locks === 0) document.body.style.overflow = savedOverflow;
}

function focusable(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    element.isConnected &&
    element !== document.body &&
    !element.closest('[inert], [hidden]') &&
    !(element as HTMLButtonElement).disabled
  );
}

/** Outside the dialog's own box: the press landed on its ::backdrop. */
function onScrim(event: MouseEvent, dialog: HTMLDialogElement) {
  if (event.target !== dialog) return false;
  const box = dialog.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  );
}

/**
 * The one modal overlay: a native `<dialog>` opened with `showModal()`, so it sits in the top
 * layer and the page behind it is inert. Focus moves in on open, Tab wraps inside it, Escape
 * dismisses it, the page cannot scroll behind it, and focus returns to the opener on close.
 * Non-modal popovers and tooltips do not use it: they never trap focus.
 */
export function ModalDialog({
  label,
  labelledBy,
  describedBy,
  onDismiss,
  dismissOnOutside,
  initialFocus,
  returnFocus,
  variant = 'dialog',
  className,
  children,
}: Readonly<ModalDialogProps>) {
  const ref = useRef<HTMLDialogElement>(null);
  // Read through a ref so that a re-render of the owner never closes and reopens the dialog.
  const latest = useRef({ onDismiss, dismissOnOutside, returnFocus, initialFocus });
  latest.current = { onDismiss, dismissOnOutside, returnFocus, initialFocus };

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    const top = () => stack.at(-1) === dialog;
    let pressOnScrim = false;

    function onKeyDown(event: KeyboardEvent) {
      if (!top()) return;
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        latest.current.onDismiss('escape');
        return;
      }
      containDialogTab(event, dialog);
    }
    // The browser's own close request: React stays in charge of whether the dialog closes.
    function onCancel(event: Event) {
      event.preventDefault();
      if (top()) latest.current.onDismiss('escape');
    }
    // A close the browser made without asking (it may skip a repeated close request). The event
    // is queued, so one from an earlier close can arrive after the dialog reopened (React
    // re-runs this effect in development): only a dialog that is still closed was dismissed.
    function onClose() {
      if (!dialog!.open) latest.current.onDismiss('escape');
    }
    function onPointerDown(event: PointerEvent) {
      pressOnScrim = onScrim(event, dialog!);
    }
    // Both ends of the press must be on the scrim: a drag out of a field never dismisses.
    function onClick(event: MouseEvent) {
      const started = pressOnScrim;
      pressOnScrim = false;
      if (!started || !onScrim(event, dialog!) || !top()) return;
      if (!latest.current.dismissOnOutside) return;
      if (dialog!.querySelector('[aria-busy="true"]')) return;
      latest.current.onDismiss('outside');
    }

    stack.push(dialog);
    lockScroll();
    if (!dialog.open) dialog.showModal();
    (latest.current.initialFocus?.current ?? firstTabbable(dialog) ?? dialog).focus();
    window.addEventListener('keydown', onKeyDown);
    dialog.addEventListener('cancel', onCancel);
    dialog.addEventListener('close', onClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('click', onClick);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      dialog.removeEventListener('cancel', onCancel);
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('click', onClick);
      stack.splice(stack.indexOf(dialog), 1);
      if (dialog.open) dialog.close();
      unlockScroll();
      const back = latest.current.returnFocus;
      if (back) back();
      else if (focusable(opener)) opener.focus();
    };
  }, []);

  return createPortal(
    <dialog
      ref={ref}
      className={cn('overlay', `overlay--${variant}`, className)}
      aria-modal="true"
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      tabIndex={-1}
    >
      {children}
    </dialog>,
    document.body,
  );
}
