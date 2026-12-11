import { Check, Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { IconButton } from '@/components/ui/button';

type Preference = 'system' | 'light' | 'dark';
const LABEL: Record<Preference, string> = { system: 'System', light: 'Light', dark: 'Dark' };
const ICON = { system: Monitor, light: Sun, dark: Moon };
const PREFERENCES: readonly Preference[] = ['system', 'light', 'dark'];

/** A non-modal radio menu for the stored theme preference. */
export function ThemeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const items = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();

  useEffect(() => setMounted(true), []);

  const current: Preference =
    mounted && theme && PREFERENCES.includes(theme as Preference)
      ? (theme as Preference)
      : 'system';
  const effective = resolvedTheme === 'dark' ? 'Dark' : 'Light';
  const state =
    current === 'system' ? `System (${mounted ? effective : 'follows device'})` : LABEL[current];
  const Icon = ICON[current];

  useEffect(() => {
    if (!open) return;
    items.current[PREFERENCES.indexOf(current)]?.focus();
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [current, open]);

  const closeAndReturn = () => {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const choose = (preference: Preference) => {
    setTheme(preference);
    closeAndReturn();
  };
  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = items.current.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = (index + 1) % PREFERENCES.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + PREFERENCES.length) % PREFERENCES.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = PREFERENCES.length - 1;
    else if (event.key === 'Escape') {
      event.preventDefault();
      closeAndReturn();
      return;
    } else if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (next !== null) {
      event.preventDefault();
      items.current[next]?.focus();
    }
  };

  return (
    <div className="theme-menu">
      <IconButton
        ref={trigger}
        variant="outline"
        className="header-theme flex-shrink-0"
        aria-label={`Theme preference: ${state}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon />
      </IconButton>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label="Theme preference"
          className="theme-menu__content"
          onKeyDown={onMenuKeyDown}
        >
          {PREFERENCES.map((preference, index) => {
            const OptionIcon = ICON[preference];
            const selected = preference === current;
            return (
              <button
                ref={(node) => {
                  items.current[index] = node;
                }}
                key={preference}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className="theme-menu__item"
                onClick={() => choose(preference)}
              >
                <OptionIcon aria-hidden="true" />
                <span className="theme-menu__label">
                  <span>{LABEL[preference]}</span>
                  {preference === 'system' && (
                    <span className="theme-menu__detail">Effective theme: {effective}</span>
                  )}
                </span>
                <Check className="theme-menu__check" aria-hidden="true" data-selected={selected} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
