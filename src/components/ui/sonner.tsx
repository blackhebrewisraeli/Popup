import { Toaster as Sonner } from 'sonner';

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            'group toast group-[.toaster]:bg-surface-elevated group-[.toaster]:text-text-primary group-[.toaster]:border-border-subtle group-[.toaster]:shadow-(--shadow-overlay)',
          description: 'group-[.toast]:text-text-secondary',
          actionButton: 'group-[.toast]:bg-action-primary group-[.toast]:text-action-foreground',
          cancelButton: 'group-[.toast]:bg-surface-secondary group-[.toast]:text-text-secondary',
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
