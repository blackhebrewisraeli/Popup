/**
 * An element's text with each RecordedTime disclosure replaced by its label and its exact UTC text
 * in brackets,
 * as the opened disclosure shows it, so assertions do not depend on the machine's time zone.
 */
export function withTimes(element: Element | null | undefined): string | undefined {
  if (!element) return undefined;
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('details.recorded-time').forEach((time) => {
    const label = time.querySelector('.recorded-time__label')?.textContent ?? '';
    const utc = time.querySelector('.recorded-time__details code')?.textContent;
    time.replaceWith(`${label}[${utc}]`);
  });
  return copy.textContent ?? '';
}
