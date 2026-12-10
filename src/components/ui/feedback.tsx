import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { AlertCircle, CheckCircle2, Circle, Info, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';

const badgeVariants = cva('control-badge', {
  variants: {
    tone: {
      neutral: 'control-badge--neutral',
      selected: 'control-badge--selected',
      success: 'control-badge--success',
      error: 'control-badge--error',
      warning: 'control-badge--warning',
      unavailable: 'control-badge--unavailable',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ tone, className, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

const statusIcon = {
  current: CheckCircle2,
  stale: TriangleAlert,
  failed: AlertCircle,
  'read-only': Circle,
  synthetic: Info,
  historical: Circle,
} as const;

export type StatusTone = keyof typeof statusIcon;

export function Status({
  tone,
  children,
  className,
  live = false,
}: Readonly<{
  tone: StatusTone;
  children: React.ReactNode;
  className?: string;
  live?: boolean;
}>) {
  const Icon = statusIcon[tone];
  return (
    <span
      className={cn('control-status', `control-status--${tone}`, className)}
      role={live ? 'status' : undefined}
    >
      <Icon aria-hidden="true" />
      {children}
    </span>
  );
}

const alertIcon = {
  information: Info,
  success: CheckCircle2,
  warning: TriangleAlert,
  error: AlertCircle,
  unavailable: Info,
} as const;

export type AlertTone = keyof typeof alertIcon;

export function Alert({
  tone = 'information',
  title,
  children,
  actions,
  className,
}: Readonly<{
  tone?: AlertTone;
  title?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}>) {
  const Icon = alertIcon[tone];
  return (
    <div
      className={cn('control-alert', `control-alert--${tone}`, className)}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <Icon className="control-alert__icon" aria-hidden="true" />
      <div className="control-alert__content">
        {title && (
          <>
            <strong>{title}</strong>{' '}
          </>
        )}
        <div>{children}</div>
      </div>
      {actions && <div className="control-alert__actions">{actions}</div>}
    </div>
  );
}
