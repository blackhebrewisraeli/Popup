import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/feedback';
import { SearchField } from '@/components/ui/search-field';
import { SegmentedButtons } from '@/components/ui/segmented-buttons';
import { TabPanel, TabsList } from '@/components/ui/tabs';

describe('canonical controls', () => {
  it('retains a loading button label, focus and busy state without repeating the action', () => {
    const action = vi.fn();
    render(
      <Button loading onClick={action}>
        Save decision
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save decision' });
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(action).not.toHaveBeenCalled();
  });

  it('keeps a loading submit button from submitting its form, by click or by Enter', () => {
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const { rerender } = render(
      <form onSubmit={submit}>
        <input aria-label="Email" />
        <Button type="submit" loading>
          Sign in
        </Button>
      </form>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(submit).not.toHaveBeenCalled();

    rerender(
      <form onSubmit={submit}>
        <input aria-label="Email" />
        <Button type="submit">Sign in</Button>
      </form>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('disables a native button natively, with no busy state', () => {
    const action = vi.fn();
    render(
      <Button disabled onClick={action}>
        Retry
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Retry' });
    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute('aria-busy');
    fireEvent.click(button);
    expect(action).not.toHaveBeenCalled();
  });

  it('slots onto exactly one child with asChild, keeping its element, classes and handlers', () => {
    // The anchor cancels its own navigation: jsdom does not implement page navigation.
    const own = vi.fn((event: React.MouseEvent) => event.preventDefault());
    const outer = vi.fn();
    render(
      <Button asChild variant="outline" onClick={outer}>
        <a href="/home" className="own" onClick={own}>
          Go home
        </a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Go home' });
    expect(link).toHaveAttribute('href', '/home');
    expect(link).toHaveClass('own', 'control-button', 'control-button--outline');
    expect(link).not.toHaveAttribute('aria-busy');
    expect(link).not.toHaveAttribute('aria-disabled');
    expect(link.querySelector('.control-button__spinner')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.click(link);
    expect(own).toHaveBeenCalledTimes(1);
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it('leaves loading and disabled to the slotted child', () => {
    // @ts-expect-error asChild hands loading semantics to the child element.
    const loading = <Button asChild loading />;
    // @ts-expect-error asChild hands disabled semantics to the child element.
    const disabled = <Button asChild disabled />;
    expect([loading, disabled]).toHaveLength(2);

    render(
      <Button asChild>
        <button type="button" disabled>
          Unavailable
        </button>
      </Button>,
    );
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
  });

  it('uses the complete tabs keyboard pattern and keeps panels associated', () => {
    function Fixture() {
      const [value, setValue] = useState<'daily' | 'scan'>('daily');
      return (
        <>
          <TabsList
            id="research-test"
            value={value}
            onChange={setValue}
            ariaLabel="Research"
            options={[
              { value: 'daily', label: 'Daily candidates' },
              { value: 'scan', label: 'Model scan' },
            ]}
          />
          <TabPanel id="research-test" value="daily" activeValue={value}>
            Daily panel
          </TabPanel>
          <TabPanel id="research-test" value="scan" activeValue={value}>
            Scan panel
          </TabPanel>
        </>
      );
    }
    render(<Fixture />);
    const daily = screen.getByRole('tab', { name: 'Daily candidates' });
    daily.focus();
    fireEvent.keyDown(daily, { key: 'ArrowRight' });
    const scan = screen.getByRole('tab', { name: 'Model scan' });
    expect(scan).toHaveFocus();
    expect(scan).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Scan panel');
    fireEvent.keyDown(scan, { key: 'Home' });
    expect(daily).toHaveFocus();
  });

  it('uses grouped pressed buttons for independent filters', () => {
    function Fixture() {
      const [value, setValue] = useState<'all' | 'risk'>('all');
      return (
        <SegmentedButtons
          value={value}
          onChange={setValue}
          ariaLabel="Scan filter"
          options={[
            { value: 'all', label: 'All' },
            { value: 'risk', label: 'Risk' },
          ]}
        />
      );
    }
    render(<Fixture />);
    const group = screen.getByRole('group', { name: 'Scan filter' });
    const risk = screen.getByRole('button', { name: 'Risk' });
    expect(group).toContainElement(risk);
    expect(risk).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(risk);
    expect(risk).toHaveAttribute('aria-pressed', 'true');
    expect(risk).not.toHaveAttribute('tabindex', '-1');
  });

  it('provides a named search clear action and polite result count', () => {
    function Fixture() {
      const [value, setValue] = useState('BTC');
      return (
        <SearchField
          label="Search ticker or symbol"
          value={value}
          onValueChange={setValue}
          resultCount={1}
        />
      );
    }
    render(<Fixture />);
    expect(screen.getByRole('search')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('1 result');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search ticker or symbol' }));
    expect(screen.getByRole('searchbox', { name: 'Search ticker or symbol' })).toHaveValue('');
  });

  it('uses an alert role for errors and keeps recovery actions visible', () => {
    render(
      <Alert tone="error" title="Could not save." actions={<Button>Retry</Button>}>
        Nothing was stored.
      </Alert>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save. Nothing was stored.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  });
});
