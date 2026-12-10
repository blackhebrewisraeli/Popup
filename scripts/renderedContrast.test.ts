import { renderedContrastAudit } from './renderedContrast';

// jsdom has no canvas or oklch(): tests pass computed rgb()/rgba() strings through this parser.
const parse = (css: string) => {
  const parts = /rgba?\(([^)]+)\)/
    .exec(css)?.[1]
    ?.split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  return parts ? [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1] : [0, 0, 0, 0];
};

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('rendered contrast audit', () => {
  it('composites translucent backgrounds and applies the text minimums', () => {
    document.body.innerHTML = `
      <div style="background-color: rgb(0, 0, 0)">
        <p id="ok" style="color: rgb(255, 255, 255)">Readable</p>
        <div style="background-color: rgba(255, 255, 255, 0.5)">
          <span id="mid" style="color: rgb(128, 128, 128)">On grey</span>
        </div>
        <h2 id="large" style="color: rgb(118, 118, 118); font-size: 24px">Large</h2>
      </div>
      <span class="sr-only" style="color: rgb(0, 0, 0)">Hidden</span>`;
    const { text } = renderedContrastAudit(document, parse);
    const by = Object.fromEntries(text.map((r) => [r.where, r]));
    expect(by['p#ok']?.ratio).toBeCloseTo(21, 0);
    expect(by['span#mid']).toMatchObject({ bg: '#808080', need: 4.5 });
    expect(by['span#mid']?.ratio).toBeLessThan(1.1);
    expect(by['h2#large']?.need).toBe(3);
    expect(text.some((r) => r.sample === 'Hidden')).toBe(false);
  });

  it('checks placeholders and field borders against their surroundings', () => {
    document.body.innerHTML = `
      <form style="background-color: rgb(255, 255, 255)">
        <input id="q" placeholder="Search" style="color: rgb(0, 0, 0); border: 1px solid rgb(200, 200, 200)" />
        <button disabled style="color: rgb(220, 220, 220)">Off</button>
      </form>`;
    // jsdom has no ::placeholder styles (it logs "not implemented"): read the field's own.
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => computed(el));
    const { text, nonText } = renderedContrastAudit(document, parse);
    expect(text.find((r) => r.where === 'input#q::placeholder')?.sample).toBe('Search');
    expect(text.find((r) => r.sample === 'Off')?.disabled).toBe(true);
    expect(nonText).toHaveLength(1);
    expect(nonText[0]?.ratio).toBeLessThan(3);
  });

  it('reads colours through a canvas by default', () => {
    let fill = '';
    const ctx = {
      clearRect: () => undefined,
      fillRect: () => undefined,
      set fillStyle(css: string) {
        fill = css;
      },
      getImageData: () => ({ data: parse(fill).map((v, i) => (i === 3 ? v * 255 : v)) }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    document.body.innerHTML =
      '<p style="color: rgb(0, 0, 0); background-color: rgb(255, 255, 255)">Text</p>';
    expect(renderedContrastAudit().text[0]?.ratio).toBeCloseTo(21, 0);
  });

  it('needs a canvas when no colour parser is given', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(() => renderedContrastAudit()).toThrow('needs a 2D canvas');
  });
});
