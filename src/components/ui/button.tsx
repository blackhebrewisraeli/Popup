import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';

import { cn } from '@/lib/utils';

const buttonVariants = cva('control-button', {
  variants: {
    variant: {
      primary: 'control-button--primary',
      secondary: 'control-button--secondary',
      outline: 'control-button--outline',
      ghost: 'control-button--ghost',
      destructive: 'control-button--destructive',
      'destructive-ghost': 'control-button--destructive-ghost',
      link: 'control-button--link',
    },
    size: {
      compact: 'control-button--compact',
      default: 'control-button--default',
      large: 'control-button--large',
      icon: 'control-button--icon',
    },
  },
  defaultVariants: {
    variant: 'primary',
    size: 'default',
  },
});

type ButtonBaseProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> &
  VariantProps<typeof buttonVariants>;

export type ButtonProps = ButtonBaseProps &
  (
    | { asChild?: false; loading?: boolean; disabled?: boolean }
    // A Slot passes its props to exactly one child element, which owns its own disabled and
    // loading semantics (a router Link takes `disabled`, for example).
    | { asChild: true; loading?: never; disabled?: never }
  );

// A loading button stays focusable but does nothing: cancelling the click also stops a submit
// button from submitting its form, including implicit submission with Enter.
const preventActivation = (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault();

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading = false, children, onClick, ...props }, ref) => {
    const classes = cn(buttonVariants({ variant, size, className }));
    if (asChild) {
      return (
        <Slot ref={ref} className={classes} onClick={onClick} {...props}>
          {children}
        </Slot>
      );
    }
    return (
      <button
        ref={ref}
        className={classes}
        {...props}
        aria-busy={loading || undefined}
        aria-disabled={loading || props['aria-disabled']}
        data-loading={loading || undefined}
        onClick={loading ? preventActivation : onClick}
      >
        {loading && <LoaderCircle className="control-button__spinner" aria-hidden="true" />}
        {children}
      </button>
    );
  },
);
Button.displayName = 'Button';

export type IconButtonProps = Omit<ButtonBaseProps, 'size' | 'children'> & {
  'aria-label': string;
  children: React.ReactElement;
  loading?: boolean;
  disabled?: boolean;
};

const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>((props, ref) => (
  <Button ref={ref} size="icon" {...props} />
));
IconButton.displayName = 'IconButton';

// eslint-disable-next-line react-refresh/only-export-components
export { Button, IconButton, buttonVariants };
