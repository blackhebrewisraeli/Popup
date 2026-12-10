import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface TabOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export function TabsList<T extends string>({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: Readonly<{
  id: string;
  value: T;
  options: readonly TabOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % options.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    else return;
    event.preventDefault();
    const option = options[next];
    if (!option || option.disabled) return;
    onChange(option.value);
    refs.current[next]?.focus();
  };

  return (
    <div className={cn('control-tabs', className)} role="tablist" aria-label={ariaLabel}>
      {options.map((option, index) => (
        <button
          ref={(node) => {
            refs.current[index] = node;
          }}
          key={option.value}
          id={`${id}-tab-${option.value}`}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          aria-controls={`${id}-panel-${option.value}`}
          tabIndex={option.value === value ? 0 : -1}
          disabled={option.disabled}
          className="control-tabs__tab"
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => move(event, index)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function TabPanel<T extends string>({
  id,
  value,
  activeValue,
  children,
  className,
}: Readonly<{
  id: string;
  value: T;
  activeValue: T;
  children: ReactNode;
  className?: string;
}>) {
  return (
    <div
      id={`${id}-panel-${value}`}
      role="tabpanel"
      aria-labelledby={`${id}-tab-${value}`}
      hidden={value !== activeValue}
      className={className}
    >
      {children}
    </div>
  );
}
