import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

type Preference = 'system' | 'light' | 'dark';
const NEXT: Record<Preference, Preference> = { system: 'light', light: 'dark', dark: 'system' };
const LABEL: Record<Preference, string> = { system: 'System', light: 'Light', dark: 'Dark' };
const ICON = { system: Monitor, light: Sun, dark: Moon };

/**
 * One button that steps the stored preference System → Light → Dark. Its name states the choice
 * and, under System, the effective theme. The System/Light/Dark radio menu is Stage 4.
 */
export function ThemeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const current: Preference = mounted && theme && theme in NEXT ? (theme as Preference) : 'system';
  const next = NEXT[current];
  const effective = resolvedTheme === 'dark' ? 'Dark' : 'Light';
  const state =
    current === 'system' ? `System (${mounted ? effective : 'follows device'})` : LABEL[current];
  const name = `Theme: ${state}. Switch to ${LABEL[next]}`;
  const Icon = ICON[current];

  return (
    <Button
      variant="outline"
      size="icon"
      className="header-theme h-9 w-9 flex-shrink-0"
      aria-label={name}
      title={name}
      onClick={() => setTheme(next)}
    >
      <Icon size={16} />
    </Button>
  );
}
