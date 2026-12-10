import { Search, X } from 'lucide-react';
import { Input, type InputProps } from '@/components/ui/input';
import { IconButton } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface SearchFieldProps extends Omit<
  InputProps,
  'type' | 'value' | 'onChange' | 'aria-label'
> {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  resultCount?: number;
}

export function SearchField({
  label,
  value,
  onValueChange,
  resultCount,
  className,
  ...props
}: Readonly<SearchFieldProps>) {
  return (
    <form
      className={cn('control-search', className)}
      role="search"
      onSubmit={(event) => event.preventDefault()}
    >
      <Search className="control-search__icon" aria-hidden="true" />
      <Input
        {...props}
        className="control-search__input"
        type="search"
        aria-label={label}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
      {value && (
        <IconButton
          type="button"
          variant="ghost"
          className="control-search__clear"
          aria-label={`Clear ${label.toLowerCase()}`}
          onClick={() => onValueChange('')}
        >
          <X aria-hidden="true" />
        </IconButton>
      )}
      {resultCount !== undefined && (
        <output className="sr-only" aria-live="polite">
          {resultCount} {resultCount === 1 ? 'result' : 'results'}
        </output>
      )}
    </form>
  );
}
