// Design token audit (DESIGN.md; ported from the Phase 04 review package's token-audit.mjs).
// `npm test` runs it on the repository through designTokens.test.ts; `node scripts/designTokens.ts`
// prints the report. It fails on:
//   - drift between src/tokens.css and the approved reference docs/design/tokens.css;
//   - a token without a docs/design/token-reference.md row, or a row for no token;
//   - a custom property declared in src/styles.css that docs/design/token-migration-baseline.md
//     does not record with that exact selector and value (the R3 logo tokens included);
//   - a Tailwind bridge entry in @theme inline that maps a name to a different role;
//   - var(--x) that resolves to nothing, or a removed legacy colour utility (bg-primary, …);
//   - a colour literal or Tailwind palette colour in component styles or markup that the
//     baseline does not allow;
//   - a "/* #RRGGBB */" comment that does not match its OKLCH value;
//   - a financial, system-outcome or destructive role that aliases another role;
//   - a documented foreground/background pair below its WCAG 2.2 minimum in either theme;
//   - a docs/site/styles.css token copy that differs from the reference or lacks a dark override
//     the reference has, or a custom property, token use or colour literal outside that copy
//     (the static product page, docs/PAGES.md).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export interface DesignTokenInputs {
  tokensCss: string;
  referenceCss: string;
  tokenReference: string;
  baseline: string;
  stylesCss: string;
  /** docs/site/styles.css, the static product page. */
  siteCss: string;
  /** Component sources (src/**\/*.{ts,tsx,css}) by repository path, tokens.css and styles.css excluded. */
  sources: Record<string, string>;
}

export interface ContrastRow {
  theme: 'light' | 'dark';
  fg: string;
  bg: string;
  use: string;
  ratio: number;
  need: number;
}

export interface DesignTokenAudit {
  failures: string[];
  contrast: ContrastRow[];
  tokens: number;
  documented: number;
  hexChecked: number;
}

type Rgb = [number, number, number];

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const norm = (value: string) => value.trim().replace(/\s+/g, ' ');
const decls = (text: string) =>
  new Map(
    [...text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1] ?? '', norm(m[2] ?? '')]),
  );

/** Light (:root), dark (:root[data-theme='dark']) and per-breakpoint (@media) declarations. */
function tokenMaps(css: string) {
  const body = strip(css);
  const [lightPart = '', rest = ''] = body.split(/:root\[data-theme=['"]dark['"]\]/);
  const darkPart = rest.split('@media')[0] ?? '';
  const media = new Map<string, string>();
  for (const m of body.matchAll(/@media\s*([^{]+?)\s*\{\s*:root\s*\{([^}]*)\}/g)) {
    for (const [token, value] of decls(m[2] ?? ''))
      media.set(`${norm(m[1] ?? '')} ${token}`, value);
  }
  return { light: decls(lightPart), dark: decls(darkPart), media, text: norm(body) };
}

/** Rows of the markdown table under the `## <heading>` section, backticks removed. */
function tableRows(markdown: string, heading: string): string[][] {
  const section = markdown.split(/^## /m).find((s) => s.startsWith(heading)) ?? '';
  return section
    .split('\n')
    .filter((line) => line.startsWith('|') && !/^\|[\s|:-]+\|$/.test(line))
    .slice(1)
    .map((line) =>
      line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim().replace(/`/g, '')),
    );
}

// Colour maths: OKLCH -> sRGB per Björn Ottosson; WCAG 2.x relative luminance.
const enc = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const dec = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

export function oklchToRgb(L: number, C: number, H: number): Rgb {
  const a = C * Math.cos((H * Math.PI) / 180);
  const b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin: Rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((v) => Math.min(1, Math.max(0, enc(v)))) as Rgb;
}

export function contrast(a: Rgb, b: Rgb): number {
  const lum = (rgb: Rgb) => {
    const [r, g, bl] = rgb.map(dec) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function parseOklch(text: string) {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+))?\s*\)$/.exec(
    text.trim(),
  );
  return m
    ? {
        L: Number(m[1]),
        C: Number(m[2]),
        H: Number(m[3]),
        alpha: m[4] === undefined ? 1 : Number(m[4]),
      }
    : null;
}

const hex = (rgb: Rgb) =>
  '#' +
  rgb
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase();

const PROTECTED = [
  '--positive',
  '--negative',
  '--success',
  '--error',
  '--action-destructive',
  '--action-destructive-hover',
  '--action-destructive-pressed',
];
const LITERAL =
  /#[0-9a-fA-F]{3,8}\b(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|:\s*(?:white|black|red|green|blue|gray|grey)\b/g;
const PALETTE =
  /(?<![\w-])(?:bg|text|border|ring|outline|decoration|fill|stroke|divide|placeholder|caret|accent|from|via|to|shadow)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}|white|black)(?![\w-])/g;
const LEGACY_UTILITY =
  /(?<![\w-])(?:bg|text|border|ring|outline|decoration|fill|stroke|divide|placeholder|caret|accent|from|via|to)-(?:background|foreground|(?:card|popover|primary|secondary|muted|accent|destructive)(?:-foreground)?|input|ring|border|sidebar[\w-]*|chart-\d)(?![\w-])/g;

/** Foreground/background pairs and their minimum ratio (text 4.5:1, non-text UI 3:1). */
function contrastPairs(): [string, string, number, string][] {
  const surfaces = ['--canvas', '--surface', '--surface-secondary', '--surface-elevated'];
  const T = 4.5;
  const UI = 3;
  return [
    ...['--text-primary', '--text-secondary'].flatMap((f) =>
      [...surfaces, '--selection-background', '--information-background'].map(
        (b): [string, string, number, string] => [f, b, T, 'text'],
      ),
    ),
    ...['--canvas', '--surface', '--surface-secondary'].map(
      (b): [string, string, number, string] => ['--text-muted', b, T, 'tertiary text'],
    ),
    ...[...surfaces, '--selection-background'].map((b): [string, string, number, string] => [
      '--link',
      b,
      T,
      'link',
    ]),
    ['--selection-foreground', '--selection-background', T, 'selected control label'],
    ...['--action-primary', '--action-hover', '--action-pressed'].map(
      (b): [string, string, number, string] => [
        '--action-foreground',
        b,
        T,
        'primary button label',
      ],
    ),
    ...['--action-destructive', '--action-destructive-hover', '--action-destructive-pressed'].map(
      (b): [string, string, number, string] => [
        '--action-destructive-foreground',
        b,
        T,
        'destructive button label',
      ],
    ),
    ...[...surfaces, '--action-destructive-background'].map(
      (b): [string, string, number, string] => [
        '--action-destructive',
        b,
        T,
        'destructive ghost label',
      ],
    ),
    ...['--positive', '--negative'].flatMap((f) =>
      [...surfaces, '--selection-background', `${f}-background`].map(
        (b): [string, string, number, string] => [f, b, T, 'financial value'],
      ),
    ),
    ['--success', '--success-background', T, 'status'],
    ['--error', '--error-background', T, 'status'],
    ...surfaces.map((b): [string, string, number, string] => ['--error', b, T, 'field error text']),
    ['--warning', '--warning-background', T, 'status'],
    ['--information', '--information-background', T, 'notice'],
    ['--unavailable', '--unavailable-background', T, 'status'],
    ...['--canvas', '--surface', '--surface-secondary'].map(
      (b): [string, string, number, string] => [
        '--border-strong',
        b,
        UI,
        'field / control boundary',
      ],
    ),
    ...[...surfaces, '--selection-background'].map((b): [string, string, number, string] => [
      '--focus-ring',
      b,
      UI,
      'focus indicator',
    ]),
    ['--action-primary', '--selection-background', UI, 'selection indicator'],
    ...['--surface', '--canvas'].map((b): [string, string, number, string] => [
      '--error',
      b,
      UI,
      'invalid field border',
    ]),
    ...['--series-primary', '--series-benchmark', '--series-secondary', '--series-tertiary'].map(
      (f): [string, string, number, string] => [f, '--surface', UI, 'chart series'],
    ),
  ];
}

export function auditDesignTokens(input: DesignTokenInputs): DesignTokenAudit {
  const failures: string[] = [];
  const fail = (message: string) => failures.push(message);
  const prod = tokenMaps(input.tokensCss);
  const ref = tokenMaps(input.referenceCss);
  const defined = new Set([
    ...prod.light.keys(),
    ...prod.dark.keys(),
    ...[...prod.media.keys()].map((k) => k.split(' ').at(-1) ?? ''),
  ]);

  // Drift from the approved reference.
  for (const [scope, a, b] of [
    ['light', prod.light, ref.light],
    ['dark', prod.dark, ref.dark],
    ['responsive', prod.media, ref.media],
  ] as const) {
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      if (a.get(key) !== b.get(key))
        fail(
          `drift (${scope}) ${key}: src/tokens.css ${a.get(key) ?? 'missing'}, reference ${b.get(key) ?? 'missing'}`,
        );
    }
  }
  if (!failures.length && prod.text !== ref.text)
    fail('src/tokens.css differs from docs/design/tokens.css outside token values');

  // Documentation.
  const documented = new Set(
    [...input.tokenReference.matchAll(/^\|\s*`(--[\w-]+)`/gm)].map((m) => m[1] ?? ''),
  );
  const undocumented = [...defined].filter((t) => !documented.has(t));
  const unknownRows = [...documented].filter((t) => !defined.has(t));
  if (undocumented.length)
    fail(`tokens without a token-reference.md row: ${undocumented.join(', ')}`);
  if (unknownRows.length)
    fail(`token-reference.md rows for undefined tokens: ${unknownRows.join(', ')}`);

  // src/styles.css: production-only declarations and the Tailwind bridge.
  const styles = strip(input.stylesCss);
  const recorded = new Set(
    tableRows(input.baseline, 'Production-only declarations').map(
      ([sel, token, value]) => `${sel} ${token}: ${value}`,
    ),
  );
  const declared = new Set<string>();
  const productionOnly = new Set<string>();
  const bridge = new Set<string>();
  for (const m of styles.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = norm(m[1] ?? '');
    for (const [token, value] of decls(m[2] ?? '')) {
      if (selector !== '@theme inline') {
        declared.add(`${selector} ${token}: ${value}`);
        productionOnly.add(token);
        continue;
      }
      bridge.add(token);
      const role = /^--color-(.+)$/.exec(token)?.[1];
      const line = /^--text-(.+)--line-height$/.exec(token)?.[1];
      const size = /^--text-(.+)$/.exec(token)?.[1];
      const radiusTarget = {
        '--radius-sm': '--radius-control',
        '--radius-md': '--radius-control',
        '--radius-lg': '--radius-panel',
        '--radius-xl': '--radius-panel',
        '--radius-2xl': '--radius-overlay',
        '--radius-3xl': '--radius-overlay',
        '--radius-4xl': '--radius-overlay',
      }[token];
      let expected: string | null = null;
      if (role) expected = `var(--${role})`;
      else if (line) expected = `var(--type-${line}-line)`;
      else if (size) expected = `var(--type-${size}-size)`;
      else if (radiusTarget) expected = `var(${radiusTarget})`;
      const target = /^var\((--[\w-]+)\)$/.exec(expected ?? '')?.[1];
      if (expected !== value || (target && !defined.has(target)))
        fail(`@theme inline ${token}: ${value} is not a same-role alias of a defined token`);
    }
  }
  for (const d of declared)
    if (!recorded.has(d))
      fail(`src/styles.css declares ${d}, not recorded in token-migration-baseline.md`);
  for (const r of recorded)
    if (!declared.has(r))
      fail(`token-migration-baseline.md records ${r}, not declared in src/styles.css`);

  // var() resolution, colour literals and removed utilities.
  const runtime = new Set(
    tableRows(input.baseline, 'Runtime custom properties').map(([name]) => name ?? ''),
  );
  const resolves = (t: string) =>
    defined.has(t) ||
    productionOnly.has(t) ||
    bridge.has(t) ||
    runtime.has(t) ||
    t.startsWith('--tw-');
  const allowed = new Set(
    tableRows(input.baseline, 'Allowed colour literals').flatMap(([file, literals = '']) =>
      literals.split(/,\s*/).map((l) => `${file} ${l}`),
    ),
  );
  const stylesWithoutRecorded = styles.replace(/(--[\w-]+)\s*:\s*[^;]+;/g, (d, token: string) =>
    productionOnly.has(token) ? '' : d,
  );
  for (const [file, text] of Object.entries({
    'src/styles.css': stylesWithoutRecorded,
    ...input.sources,
  })) {
    const body = file.endsWith('.css') ? strip(text) : text;
    const missing = [
      ...new Set([...body.matchAll(/(?:var\(|-\()(--[\w-]+)/g)].map((m) => m[1] ?? '')),
    ].filter((t) => !resolves(t));
    if (missing.length) fail(`${file} references undefined tokens: ${missing.join(', ')}`);
    const literals = [
      ...new Set([...body.matchAll(LITERAL), ...body.matchAll(PALETTE)].map((m) => m[0])),
    ].filter((l) => !allowed.has(`${file} ${l}`));
    if (literals.length) fail(`${file} contains colour literals: ${literals.join(', ')}`);
    const legacy = [...new Set([...body.matchAll(LEGACY_UTILITY)].map((m) => m[0]))];
    if (legacy.length) fail(`${file} uses removed legacy colour utilities: ${legacy.join(', ')}`);
  }

  // Hex comments in src/tokens.css match their OKLCH values (±1 per 8-bit channel).
  let hexChecked = 0;
  for (const line of input.tokensCss.split('\n')) {
    const m = /(--[\w-]+):\s*(oklch\([^)]*\));\s*\/\*\s*(#[0-9A-Fa-f]{6})/.exec(line);
    const o = m && parseOklch(m[2] ?? '');
    if (!m || !o) continue;
    hexChecked++;
    const got = oklchToRgb(o.L, o.C, o.H);
    const want = [1, 3, 5].map((i) => parseInt((m[3] ?? '').slice(i, i + 2), 16));
    if (got.some((v, i) => Math.abs(Math.round(v * 255) - (want[i] ?? 0)) > 1))
      fail(`${m[1]}: comment ${m[3]} but ${m[2]} renders ${hex(got)}`);
  }

  // Role independence.
  for (const token of PROTECTED) {
    for (const [theme, map] of [
      ['light', prod.light],
      ['dark', prod.dark],
    ] as const) {
      if (map.get(token)?.startsWith('var('))
        fail(
          `${token} (${theme}) is an alias (${map.get(token)}); protected roles must be literal`,
        );
    }
  }

  // Contrast.
  const resolve = (token: string, theme: 'light' | 'dark', seen = new Set<string>()): string => {
    if (seen.has(token)) throw new Error(`token cycle at ${token}`);
    seen.add(token);
    const value =
      (theme === 'dark' ? prod.dark.get(token) : undefined) ?? prod.light.get(token) ?? '';
    const next = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    return next ? resolve(next, theme, seen) : value;
  };
  const contrastRows: ContrastRow[] = [];
  for (const theme of ['light', 'dark'] as const) {
    for (const [fg, bg, need, use] of contrastPairs()) {
      const [a, b] = [fg, bg].map((t) => parseOklch(resolve(t, theme)));
      if (!a || !b || a.alpha !== 1 || b.alpha !== 1) {
        fail(`${theme}: ${fg} on ${bg} is not a pair of opaque OKLCH colours`);
        continue;
      }
      const ratio = contrast(oklchToRgb(a.L, a.C, a.H), oklchToRgb(b.L, b.C, b.H));
      contrastRows.push({ theme, fg, bg, use, ratio, need });
      if (ratio < need)
        fail(`${theme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${need}:1 (${use})`);
    }
  }

  // docs/site/styles.css: copies of approved values under the same names, dark values in a
  // prefers-color-scheme block (the page has no theme script). It declares nothing else.
  const site = strip(input.siteCss);
  const siteLight = /(?:^|\})\s*:root\s*\{([^}]*)\}/.exec(site)?.[1];
  const siteDark = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}/.exec(
    site,
  )?.[1];
  if (siteLight === undefined || siteDark === undefined)
    fail('docs/site/styles.css needs a :root token copy and a prefers-color-scheme: dark copy');
  const copied = decls(siteLight ?? '');
  for (const [scope, block, expected] of [
    ['light', siteLight, (t: string) => ref.light.get(t)],
    ['dark', siteDark, (t: string) => ref.dark.get(t) ?? ref.light.get(t)],
  ] as const) {
    for (const [token, value] of decls(block ?? ''))
      if (value !== expected(token))
        fail(
          `docs/site/styles.css (${scope}) ${token}: ${value}, reference ${expected(token) ?? 'missing'}`,
        );
  }
  // A copied token with a reference dark value must be overridden too, or dark mode would
  // silently keep the light value.
  const darkCopied = decls(siteDark ?? '');
  const darkMissing = [...copied.keys()].filter((t) => ref.dark.has(t) && !darkCopied.has(t));
  if (darkMissing.length)
    fail(`docs/site/styles.css (dark) misses reference overrides: ${darkMissing.join(', ')}`);
  const siteRules = site.replace(siteLight ?? '', '').replace(siteDark ?? '', '');
  const stray = [...siteRules.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]);
  if (stray.length)
    fail(`docs/site/styles.css declares outside its token copy: ${stray.join(', ')}`);
  const uncopied = [...new Set([...site.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1] ?? ''))];
  const missing = uncopied.filter((t) => !copied.has(t));
  if (missing.length)
    fail(`docs/site/styles.css uses tokens it does not copy: ${missing.join(', ')}`);
  const siteLiterals = siteRules.match(LITERAL);
  if (siteLiterals)
    fail(`docs/site/styles.css contains colour literals: ${siteLiterals.join(', ')}`);

  return {
    failures,
    contrast: contrastRows,
    tokens: defined.size,
    documented: documented.size,
    hexChecked,
  };
}

/** Reads the repository this script belongs to; it takes no path, so it cannot be pointed elsewhere. */
export function readDesignTokenInputs(): DesignTokenInputs {
  const root = join(import.meta.dirname, '..');
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const sources: Record<string, string> = {};
  for (const entry of readdirSync(join(root, 'src'), { recursive: true }).map(String)) {
    const path = `src/${entry.split('\\').join('/')}`;
    if (!/\.(tsx?|css)$/.test(path) || /\.(test|spec)\.tsx?$|^src\/test\/|\.d\.ts$/.test(path))
      continue;
    if (path === 'src/tokens.css' || path === 'src/styles.css') continue;
    sources[path] = read(path);
  }
  return {
    tokensCss: read('src/tokens.css'),
    referenceCss: read('docs/design/tokens.css'),
    tokenReference: read('docs/design/token-reference.md'),
    baseline: read('docs/design/token-migration-baseline.md'),
    stylesCss: read('src/styles.css'),
    siteCss: read('docs/site/styles.css'),
    sources,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = auditDesignTokens(readDesignTokenInputs());
  console.log(
    `Tokens ${result.tokens}, documented ${result.documented}, hex comments ${result.hexChecked}, contrast pairs ${result.contrast.length}`,
  );
  for (const r of result.contrast)
    console.log(
      `${r.theme}\t${r.fg} on ${r.bg}\t${r.ratio.toFixed(2)}:1 (min ${r.need}:1, ${r.use})`,
    );
  console.log(
    result.failures.length
      ? `FAIL (${result.failures.length})\n- ${result.failures.join('\n- ')}`
      : 'PASS: design token audit',
  );
  process.exitCode = result.failures.length ? 1 : 0;
}
