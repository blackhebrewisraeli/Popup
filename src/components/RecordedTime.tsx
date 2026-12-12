import { cn } from '@/lib/utils';

const ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):?(\d{2}))$/;

export interface ParsedRecordedTime {
  date: Date;
  utc: string;
  source: string;
}

/**
 * Where a numeric (epoch-millisecond) time came from. A number alone never says: Binance-reported
 * values and times Popup computed are both integers, so every numeric caller names its origin.
 */
export type NumericTimeProvenance = 'binance' | { derived: string };

function utcEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

// The parser is exported for deterministic precision/offset contract tests.
// eslint-disable-next-line react-refresh/only-export-components
export function parseRecordedTime(value: string | number): ParsedRecordedTime | null {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return { date, utc: date.toISOString(), source: String(value) };
  }

  const match = ISO_TIMESTAMP.exec(value);
  if (!match) return null;
  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    fraction,
    ,
    sign,
    offsetHourText,
    offsetMinuteText,
  ] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = Number(offsetHourText ?? 0);
  const offsetMinute = Number(offsetMinuteText ?? 0);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  )
    return null;

  const localEpoch = utcEpoch(year, month, day, hour, minute, second);
  const localCheck = new Date(localEpoch);
  if (
    localCheck.getUTCFullYear() !== year ||
    localCheck.getUTCMonth() !== month - 1 ||
    localCheck.getUTCDate() !== day ||
    localCheck.getUTCHours() !== hour ||
    localCheck.getUTCMinutes() !== minute ||
    localCheck.getUTCSeconds() !== second
  )
    return null;

  // A `Z` zone has no sign and parses both offset parts as 0.
  const offset = (sign === '-' ? -1 : 1) * (offsetHour * 60 + offsetMinute);
  const wholeSecondEpoch = localEpoch - offset * 60_000;
  const millisecond = Number((fraction ?? '').padEnd(3, '0').slice(0, 3));
  const date = new Date(wholeSecondEpoch + millisecond);
  if (Number.isNaN(date.getTime())) return null;
  const utcWhole = new Date(wholeSecondEpoch).toISOString().replace('.000Z', '');
  return {
    date,
    utc: fraction ? `${utcWhole}.${fraction}Z` : `${utcWhole}Z`,
    source: value,
  };
}

/**
 * The interface is English, so a local time is written in English whatever the browser's language
 * (a Hebrew browser would otherwise mix Hebrew month names and bidi marks into English text). The
 * time zone stays the browser's own.
 */
const DISPLAY_LOCALE = 'en-GB';

function localText(
  date: Date,
  locale: string | undefined,
  timeZone: string | undefined,
  seconds: boolean,
) {
  return new Intl.DateTimeFormat(locale ?? DISPLAY_LOCALE, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
    timeZoneName: 'shortOffset',
    timeZone,
  }).format(date);
}

/**
 * A recorded time as exact UTC text ("2026-10-28 17:00:01.500123 UTC"), keeping the source's full
 * fraction, for places a disclosure cannot go: option labels, live status text, quoted identifiers.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function exactUtcText(value: string | number): string {
  const parsed = parseRecordedTime(value);
  return parsed ? parsed.utc.replace('T', ' ').replace('Z', ' UTC') : String(value);
}

/** HTML allows at most three fractional digits; a longer source value gets no attribute. */
function timeAttribute(parsed: ParsedRecordedTime): string | undefined {
  const fraction = /\.(\d+)Z$/.exec(parsed.utc)?.[1];
  return !fraction || fraction.length <= 3 ? parsed.utc : undefined;
}

type RecordedTimeProps = Readonly<
  {
    label?: string;
    locale?: string;
    timeZone?: string;
    seconds?: boolean;
    className?: string;
    fallback?: string;
  } & (
    | { value: string | null | undefined; provenance?: never }
    | { value: number | null | undefined; provenance: NumericTimeProvenance }
  )
>;

export function RecordedTime({
  value,
  provenance,
  label,
  locale,
  timeZone,
  seconds = false,
  className,
  fallback = '—',
}: RecordedTimeProps) {
  if (value === null || value === undefined || value === '') return <span>{fallback}</span>;
  const parsed = parseRecordedTime(value);
  if (!parsed) return <span>{fallback}</span>;
  const shown = localText(parsed.date, locale, timeZone, seconds);
  const summaryName = [label, shown, 'UTC equivalent'].filter(Boolean).join(', ');
  const dateTime = timeAttribute(parsed);

  return (
    <details className={cn('recorded-time', className)}>
      <summary aria-label={summaryName}>
        {label && <span className="recorded-time__label">{label} </span>}
        <time dateTime={dateTime}>{shown}</time>
        <span className="recorded-time__marker" aria-hidden="true">
          UTC
        </span>
      </summary>
      <div className="recorded-time__details">
        <span>UTC</span>
        <code>{parsed.utc}</code>
        {provenance === undefined && (
          <>
            <span>Source</span>
            <code>{parsed.source}</code>
          </>
        )}
        {provenance === 'binance' && (
          <>
            <span>Binance milliseconds</span>
            <code>{parsed.source}</code>
          </>
        )}
        {typeof provenance === 'object' && (
          <>
            <span>Derived by Popup</span>
            <span>{provenance.derived}</span>
          </>
        )}
      </div>
    </details>
  );
}

/**
 * The local time with its zone and nothing to open, for a disclosure's own summary line, where a
 * RecordedTime cannot nest. The record it names must show its RecordedTime once opened.
 */
export function LocalTime({
  value,
  locale,
  timeZone,
  seconds = false,
  fallback = '—',
}: Readonly<{
  value: string | null | undefined;
  locale?: string;
  timeZone?: string;
  seconds?: boolean;
  fallback?: string;
}>) {
  const parsed = value ? parseRecordedTime(value) : null;
  if (!parsed) return <span>{fallback}</span>;
  return (
    <time dateTime={timeAttribute(parsed)}>
      {localText(parsed.date, locale, timeZone, seconds)}
    </time>
  );
}

/**
 * A time in technical details such as the Research evidence: the local time and its exact UTC
 * text side by side, with nothing to open (DESIGN.md §4). The source value is shown as well when
 * it is written differently from the UTC text, and a time Popup derived says how.
 */
export function TechnicalTime({
  value,
  provenance,
  locale,
  timeZone,
  seconds = true,
  className,
  fallback = '—',
}: RecordedTimeProps) {
  if (value === null || value === undefined || value === '') return <span>{fallback}</span>;
  const parsed = parseRecordedTime(value);
  if (!parsed) return <span>{fallback}</span>;
  return (
    <span className={cn('technical-time', className)}>
      <time dateTime={timeAttribute(parsed)}>
        {localText(parsed.date, locale, timeZone, seconds)}
      </time>
      <span>
        UTC <code>{parsed.utc}</code>
      </span>
      {provenance === undefined && parsed.source !== parsed.utc && (
        <span>
          Source <code>{parsed.source}</code>
        </span>
      )}
      {provenance === 'binance' && (
        <span>
          Binance milliseconds <code>{parsed.source}</code>
        </span>
      )}
      {typeof provenance === 'object' && <span>Derived by Popup: {provenance.derived}</span>}
    </span>
  );
}
