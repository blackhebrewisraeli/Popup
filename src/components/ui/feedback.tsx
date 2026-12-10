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

export function Badge({ tone, className, ...props }: Readonly<BadgeProps>) {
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
}: Readonly<{
  tone: StatusTone;
  children: React.ReactNode;
  className?: string;
}>) {
  const Icon = statusIcon[tone];
  return (
    <span className={cn('control-status', `control-status--${tone}`, className)}>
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

/**
 * A notice that stays in view: an error is announced at once (`alert`), anything else politely
 * (`status`). Failures and refusals say what is withheld; they never stand in for missing data.
 */
export function Alert({
  tone = 'information',
  title,
  children,
  actions,
  announce = true,
  id,
  className,
}: Readonly<{
  tone?: AlertTone;
  title?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  /** False for a standing note about the page's state, read in place but never announced. */
  announce?: boolean;
  /** Lets a field name this alert in its `aria-describedby`. */
  id?: string;
  className?: string;
}>) {
  const Icon = alertIcon[tone];
  let role = 'note';
  if (announce) role = tone === 'error' ? 'alert' : 'status';
  return (
    <div // NOSONAR(S6819): <output> allows phrasing content only; an alert holds blocks and actions
      id={id}
      className={cn('control-alert', `control-alert--${tone}`, className)}
      role={role}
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

/**
 * Initial loading: a named, polite status. It never carries `aria-busy` itself, because a busy
 * live region is not announced; mark the region being filled instead.
 */
export function LoadingState({
  children,
  className,
}: Readonly<{ children: React.ReactNode; className?: string }>) {
  return <output className={cn('state-loading', className)}>{children}</output>;
}

/**
 * Holds a loading table's header and `rows` rows so the page does not jump when data arrives.
 * Decorative and silent: pair it with a LoadingState. It shows no figures.
 */
export function TableSkeleton({ rows }: Readonly<{ rows: number }>) {
  return (
    <div className="state-skeleton" aria-hidden="true">
      <span className="state-skeleton__header" />
      {Array.from({ length: rows }, (_, row) => (
        <span key={row} className="state-skeleton__row" />
      ))}
    </div>
  );
}
