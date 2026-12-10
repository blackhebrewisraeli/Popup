import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  tour?: string;
}

export function SegmentedButtons<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
  tour,
}: Readonly<{
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  tour?: string;
}>) {
  return (
    <div
      className={cn('control-segments', className)}
      role="group"
      aria-label={ariaLabel}
      data-tour={tour}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          data-tour={option.tour}
          className="control-segments__button"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
