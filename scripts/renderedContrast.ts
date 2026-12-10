// Rendered contrast audit (ported from the Phase 04 review package's rendered-contrast.js).
// It measures what the browser actually paints, after the cascade, inheritance and alpha
// compositing, which the token audit (designTokens.ts) cannot see. It needs a rendered page, so
// it is not part of `npm test`: browser automation runs it in the page, for example with
// Playwright: `await page.evaluate(\`(${renderedContrastAudit})()\`)`. Keep it self-contained:
// it is serialised into the page, so it may not use anything outside its own body.

export interface RenderedContrastRow {
  where: string;
  sample: string;
  fg: string;
  bg: string;
  ratio: number;
  need: number;
  disabled: boolean;
}

export interface RenderedContrast {
  /** Text and placeholders against their composited background (4.5:1, large text 3:1). */
  text: RenderedContrastRow[];
  /** Field borders against the surface around the field (3:1, WCAG 1.4.11). */
  nonText: RenderedContrastRow[];
}

/**
 * Audits every visible text node owner and form field under `doc.body`. `toRgba` turns a computed
 * CSS colour into [r, g, b, alpha] (0–255, alpha 0–1); by default a 1×1 canvas does it, which
 * handles every colour syntax the browser supports, including oklch().
 */
export function renderedContrastAudit(
  doc: Document = document,
  toRgba?: (css: string) => number[],
): RenderedContrast {
  const win = doc.defaultView ?? window;
  const rgba =
    toRgba ??
    (() => {
      const ctx = doc.createElement('canvas').getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('renderedContrastAudit needs a 2D canvas');
      return (css: string) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = '#000';
        ctx.fillStyle = css;
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data;
        return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0, (d[3] ?? 0) / 255];
      };
    })();
  const over = (c: number[], under: number[]) =>
    [0, 1, 2].map((i) => (c[i] ?? 0) * (c[3] ?? 1) + (under[i] ?? 0) * (1 - (c[3] ?? 1)));
  const background = (el: Element | null) => {
    const layers: number[][] = [];
    for (let n = el; n; n = n.parentElement) {
      const c = rgba(win.getComputedStyle(n).backgroundColor);
      if ((c[3] ?? 0) > 0) layers.push(c);
      if ((c[3] ?? 0) >= 1) break;
    }
    return layers.reverse().reduce((acc, c) => over(c, acc), [255, 255, 255]);
  };
  const luminance = (rgb: number[]) => {
    const [r = 0, g = 0, b = 0] = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: number[], b: number[]) => {
    const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const hex = (rgb: number[]) =>
    `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const name = (el: Element) =>
    `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList]
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('')}`;
  const shown = (el: Element) =>
    (el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true) &&
    !el.closest('.sr-only, [aria-hidden="true"]');
  const FIELD =
    'input:not([type="radio"]):not([type="checkbox"]):not([type="file"]), select, textarea';
  const row = (
    el: Element,
    fgCss: string,
    bg: number[],
    need: number,
    sample: string,
    where = name(el),
  ): RenderedContrastRow => {
    const fg = over(rgba(fgCss), bg);
    const disabled = el.matches(':disabled') || !!el.closest('[aria-disabled="true"]');
    return {
      where,
      sample: sample.trim().slice(0, 40),
      fg: hex(fg),
      bg: hex(bg),
      ratio: ratio(fg, bg),
      need,
      disabled,
    };
  };

  const text: RenderedContrastRow[] = [];
  const nonText: RenderedContrastRow[] = [];
  for (const el of doc.body.querySelectorAll('*')) {
    if (!shown(el)) continue;
    const field = el.matches(FIELD);
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
    if (!ownText && !field) continue;
    const style = win.getComputedStyle(el);
    const bg = background(el);
    const size = Number.parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number.parseInt(style.fontWeight, 10) >= 700);
    const value = (el as HTMLInputElement).value ?? '';
    text.push(row(el, style.color, bg, large ? 3 : 4.5, el.textContent || value));
    const placeholder = el.getAttribute('placeholder');
    if (field && !value && placeholder)
      text.push(
        row(
          el,
          win.getComputedStyle(el, '::placeholder').color,
          bg,
          4.5,
          placeholder,
          `${name(el)}::placeholder`,
        ),
      );
    if (field && !(el as HTMLInputElement).disabled) {
      const border = rgba(style.borderTopColor);
      if ((border[3] ?? 0) > 0)
        nonText.push(
          row(el, style.borderTopColor, background(el.parentElement), 3, 'field border'),
        );
    }
  }
  return { text, nonText };
}
