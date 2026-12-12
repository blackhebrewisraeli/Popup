import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  exactUtcText,
  LocalTime,
  parseRecordedTime,
  RecordedTime,
  TechnicalTime,
} from '@/components/RecordedTime';
import { ScrollRegion } from '@/components/ui/scroll-region';

describe('RecordedTime precision', () => {
  it.each([
    ['whole seconds', '2026-12-10T16:04:05Z', '2026-12-10T16:04:05Z'],
    ['milliseconds', '2026-12-10T16:04:05.123Z', '2026-12-10T16:04:05.123Z'],
    ['microseconds', '2026-12-10T16:04:05.123456Z', '2026-12-10T16:04:05.123456Z'],
  ])('preserves %s exactly', (_name, source, expected) => {
    expect(parseRecordedTime(source)?.utc).toBe(expected);
  });

  it('converts positive and negative offsets without changing source precision', () => {
    expect(parseRecordedTime('2026-12-10T18:04:05.123456+02:00')?.utc).toBe(
      '2026-12-10T16:04:05.123456Z',
    );
    expect(parseRecordedTime('2026-12-10T10:34:05.123456-05:30')?.utc).toBe(
      '2026-12-10T16:04:05.123456Z',
    );
  });

  it('handles date rollover during UTC conversion', () => {
    expect(parseRecordedTime('2026-01-01T00:15:00.000001+02:00')?.utc).toBe(
      '2025-12-31T22:15:00.000001Z',
    );
    expect(parseRecordedTime('2026-12-31T23:45:00-02:00')?.utc).toBe('2027-01-01T01:45:00Z');
  });

  it('keeps integer milliseconds exact without inferring where they came from', () => {
    expect(parseRecordedTime(1796918645123)).toEqual({
      date: new Date(1796918645123),
      utc: '2026-12-10T16:04:05.123Z',
      source: '1796918645123',
    });
  });

  it('labels Binance-reported milliseconds only when the caller says Binance reported them', () => {
    render(<RecordedTime value={1796918645123} provenance="binance" seconds />);
    expect(screen.getByText('Binance milliseconds')).toBeInTheDocument();
    expect(screen.getByText('1796918645123')).toBeInTheDocument();
    expect(screen.getByText('2026-12-10T16:04:05.123Z')).toBeInTheDocument();
    expect(screen.queryByText('Derived by Popup')).toBeNull();
    expect(screen.queryByText('Source')).toBeNull();
  });

  it('labels a Popup-derived time as derived, never as a Binance value', () => {
    render(
      <RecordedTime
        value={1796918645123}
        provenance={{ derived: 'Opening read minus the 60 s guard' }}
        seconds
      />,
    );
    expect(screen.getByText('Derived by Popup')).toBeInTheDocument();
    expect(screen.getByText('Opening read minus the 60 s guard')).toBeInTheDocument();
    expect(screen.getByText('2026-12-10T16:04:05.123Z')).toBeInTheDocument();
    expect(screen.queryByText('Binance milliseconds')).toBeNull();
    expect(screen.queryByText('1796918645123')).toBeNull();
  });

  it('shows a recorded string as its own source, with no Binance or derived label', () => {
    render(<RecordedTime value="2026-12-10T16:04:05.123456Z" />);
    expect(screen.getByText('Source')).toBeInTheDocument();
    expect(screen.queryByText('Binance milliseconds')).toBeNull();
    expect(screen.queryByText('Derived by Popup')).toBeNull();
  });

  it('requires numeric callers to name provenance', () => {
    // @ts-expect-error a number alone does not say whether Binance reported it or Popup derived it.
    const unnamed = <RecordedTime value={1796918645123} />;
    expect(unnamed).toBeTruthy();
  });

  it.each([null, undefined, '', 'not-a-time', '2026-02-30T12:00:00Z'])(
    'shows the missing-value fallback for %s',
    (value) => {
      render(<RecordedTime value={value} fallback="Unavailable" />);
      expect(screen.getByText('Unavailable')).toBeVisible();
    },
  );

  it('opens with keyboard activation and exposes UTC and original source as selectable text', () => {
    const source = '2026-12-10T18:04:05.123456+02:00';
    render(
      <RecordedTime value={source} label="Recorded" locale="en-GB" timeZone="Asia/Jerusalem" />,
    );
    const summary = document.querySelector('summary');
    expect(summary).not.toBeNull();
    summary!.focus();
    fireEvent.keyDown(summary!, { key: 'Enter' });
    fireEvent.click(summary!);
    expect(summary).toHaveFocus();
    expect(screen.getByText('2026-12-10T16:04:05.123456Z')).toBeVisible();
    expect(screen.getByText(source)).toBeVisible();
  });

  it('keeps the native summary available to Space activation', () => {
    render(<RecordedTime value="2026-12-10T16:04:05Z" />);
    const summary = document.querySelector('summary');
    expect(summary).not.toBeNull();
    summary!.focus();
    fireEvent.keyDown(summary!, { key: ' ' });
    fireEvent.click(summary!);
    expect(summary).toHaveFocus();
    expect(screen.getAllByText('2026-12-10T16:04:05Z')).toHaveLength(2);
  });
});

describe('TechnicalTime (evidence panel)', () => {
  it('shows local time and exact UTC side by side, with no disclosure step', () => {
    const { container } = render(
      <TechnicalTime value="2026-11-20T00:33:03.123456Z" locale="en-GB" timeZone="Asia/Tokyo" />,
    );
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('time')).toHaveTextContent(/09:33:03/);
    // Microseconds survive; the dateTime attribute takes only what it can hold.
    expect(container.querySelector('time')).not.toHaveAttribute('datetime');
    expect(container).toHaveTextContent('UTC 2026-11-20T00:33:03.123456Z');
  });

  it('names where a number came from: Binance milliseconds, or derived by Popup', () => {
    const { container, rerender } = render(
      <TechnicalTime value={1_763_598_783_000} provenance="binance" />,
    );
    expect(container).toHaveTextContent('Binance milliseconds 1763598783000');
    expect(container.querySelector('time')).toHaveAttribute('datetime', '2025-11-20T00:33:03.000Z');
    rerender(
      <TechnicalTime value={1_763_598_783_000} provenance={{ derived: 'this browser’s clock' }} />,
    );
    expect(container).toHaveTextContent('Derived by Popup: this browser’s clock');
  });
});

describe('Journal time text (Stage 6)', () => {
  it('writes exact UTC text with the source fraction, never shortened to milliseconds', () => {
    expect(exactUtcText('2026-10-28T17:00:01.500123+00:00')).toBe('2026-10-28 17:00:01.500123 UTC');
    expect(exactUtcText('2026-10-28T19:00:01.5+02:00')).toBe('2026-10-28 17:00:01.5 UTC');
    expect(exactUtcText(1_793_174_401_234)).toBe('2026-10-28 08:00:01.234 UTC');
  });

  it('names a summary line by local time and zone, with no disclosure inside the summary', () => {
    const { container } = render(
      <LocalTime value="2026-10-28T17:00:01.500123+00:00" locale="en-GB" timeZone="Asia/Tokyo" />,
    );
    expect(container.querySelector('details')).toBeNull();
    expect(container.querySelector('time')).toHaveTextContent(/29 Oct 2026, 02:00 GMT\+9/);
    // Six fractional digits do not fit the attribute, so none is given rather than a rounded one.
    expect(container.querySelector('time')).not.toHaveAttribute('datetime');
  });
});

describe('ScrollRegion hint', () => {
  it('shows the sideways hint only while the table overflows', () => {
    const table = (
      <ScrollRegion label="Binance Spot balances" hint="Scroll sideways to see every column.">
        <table>
          <caption>Binance Spot balances</caption>
        </table>
      </ScrollRegion>
    );
    render(table);
    expect(screen.queryByText('Scroll sideways to see every column.')).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
    cleanup();
    const scrollWidth = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(320);
    render(table);
    expect(
      screen.getByRole('region', { name: 'Binance Spot balances (scrolls sideways)' }),
    ).toHaveAttribute('tabindex', '0');
    expect(screen.getByText('Scroll sideways to see every column.')).toBeVisible();
    scrollWidth.mockRestore();
    clientWidth.mockRestore();
  });
});

describe('local time is English whatever the browser language', () => {
  const RealDateTimeFormat = Intl.DateTimeFormat;
  const BIDI_OR_HEBREW = /[\u0590-\u05FF\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/;

  it.each(['he-IL', 'en-US', 'en-GB'])('browser locale %s', (browserLocale) => {
    // A browser's language is the default locale: what Intl uses when given none.
    const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale, options) {
      return new RealDateTimeFormat(locale ?? browserLocale, options);
    } as typeof Intl.DateTimeFormat);
    try {
      const { container } = render(
        <>
          <RecordedTime value="2026-12-10T16:04:05.123456Z" timeZone="Asia/Jerusalem" />
          <TechnicalTime value={1_765_382_645_123} provenance="binance" timeZone="Asia/Jerusalem" />
          <LocalTime value="2026-12-10T16:04:05Z" timeZone="Asia/Jerusalem" />
        </>,
      );
      const shown = [...container.querySelectorAll('time')].map((time) => time.textContent);
      expect(shown).toEqual([
        '10 Dec 2026, 18:04 GMT+2',
        '10 Dec 2025, 18:04:05 GMT+2',
        '10 Dec 2026, 18:04 GMT+2',
      ]);
      expect(container.textContent).not.toMatch(BIDI_OR_HEBREW);
      // Exact UTC, microseconds and Binance milliseconds are untouched.
      expect(container).toHaveTextContent('2026-12-10T16:04:05.123456Z');
      expect(container).toHaveTextContent('Binance milliseconds 1765382645123');
      expect(container).toHaveTextContent('UTC 2025-12-10T16:04:05.123Z');
    } finally {
      spy.mockRestore();
    }
  });
});
