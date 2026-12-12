import { auditDesignTokens, readDesignTokenInputs, type DesignTokenInputs } from './designTokens';

const repo = readDesignTokenInputs();

/** Replaces `from` with `to` in both copies of the tokens, so the change is not also drift. */
const bothTokens = (from: string, to: string) => (i: DesignTokenInputs) => ({
  ...i,
  tokensCss: i.tokensCss.replace(from, to),
  referenceCss: i.referenceCss.replace(from, to),
});

describe('design token audit', () => {
  it('passes on the repository', () => {
    const result = auditDesignTokens(repo);
    expect(result.failures).toEqual([]);
    expect(result.tokens).toBe(result.documented);
    expect(result.hexChecked).toBeGreaterThan(70);
    expect(result.contrast.length).toBe(136);
    expect(Object.keys(repo.sources)).toContain('src/components/AuthModal.tsx');
  });

  it.each<[string, (i: DesignTokenInputs) => DesignTokenInputs, string]>([
    [
      'drift from the reference',
      (i) => ({
        ...i,
        tokensCss: i.tokensCss.replace('--positive: oklch(0.4914', '--positive: oklch(0.5114'),
      }),
      'drift (light) --positive',
    ],
    [
      'drift outside token values',
      (i) => ({
        ...i,
        tokensCss: i.tokensCss.replace('color-scheme: light;', 'color-scheme: dark;'),
      }),
      'outside token values',
    ],
    [
      'an undocumented token',
      bothTokens('  --positive:', '  --surface-tertiary: oklch(0.9 0 0);\n  --positive:'),
      'without a token-reference.md row: --surface-tertiary',
    ],
    [
      'a merged financial/system role',
      bothTokens('--positive: oklch(0.4914 0.1102 158.4);', '--positive: var(--success);'),
      '--positive (light) is an alias',
    ],
    [
      'a contrast failure',
      bothTokens('--text-muted: oklch(0.5225 0.0385 255.3)', '--text-muted: oklch(0.95 0 0)'),
      '--text-muted on --canvas',
    ],
    ['a wrong hex comment', bothTokens('/* #0D7348 */', '/* #000000 */'), 'comment #000000'],
    [
      'a remapped logo token',
      (i) => ({
        ...i,
        stylesCss: i.stylesCss.replace(
          '--brand-logo-ink: oklch(0.296 0.044 260.6)',
          '--brand-logo-ink: var(--text-primary)',
        ),
      }),
      'declares :root --brand-logo-ink: var(--text-primary)',
    ],
    [
      'an undocumented production token',
      (i) => ({
        ...i,
        stylesCss: i.stylesCss.replace(
          '--brand-logo-ink: oklch(0.296 0.044 260.6);',
          '--brand-logo-ink: oklch(0.296 0.044 260.6);\n  --brand-blue: oklch(0.6 0.2 30);',
        ),
      }),
      'declares :root --brand-blue',
    ],
    [
      'an invalid bridge alias',
      (i) => ({
        ...i,
        stylesCss: i.stylesCss.replace(
          '--color-surface: var(--surface);',
          '--color-surface: var(--canvas);',
        ),
      }),
      '@theme inline --color-surface',
    ],
    [
      'a raw literal in component CSS',
      (i) => ({ ...i, stylesCss: `${i.stylesCss}\n.x { color: #ff0000; }` }),
      'src/styles.css contains colour literals: #ff0000',
    ],
    [
      'an unresolved token',
      (i) => ({ ...i, stylesCss: `${i.stylesCss}\n.x { color: var(--signal-red); }` }),
      'references undefined tokens: --signal-red',
    ],
    [
      'a palette class in markup',
      (i) => ({
        ...i,
        sources: { ...i.sources, 'src/components/X.tsx': '<p className="text-red-500" />' },
      }),
      'colour literals: text-red-500',
    ],
    [
      'an allowed literal in another file',
      (i) => ({
        ...i,
        sources: { ...i.sources, 'src/components/X.tsx': '<path fill="#4285F4" />' },
      }),
      'X.tsx contains colour literals: #4285F4',
    ],
    [
      'a removed legacy utility',
      (i) => ({
        ...i,
        sources: {
          ...i.sources,
          'src/components/X.tsx': '<p className="bg-primary text-muted-foreground" />',
        },
      }),
      'bg-primary, text-muted-foreground',
    ],
    [
      'product page drift',
      (i) => ({
        ...i,
        siteCss: i.siteCss.replace('--canvas: oklch(0.1954', '--canvas: oklch(0.2'),
      }),
      'docs/site/styles.css (dark) --canvas',
    ],
    [
      'a removed product page dark override',
      (i) => ({
        ...i,
        siteCss: i.siteCss.replace(/\n\s*--canvas: oklch\(0\.1954[^;]*;/, ''),
      }),
      'docs/site/styles.css (dark) misses reference overrides: --canvas',
    ],
    [
      'a product page colour literal',
      (i) => ({ ...i, siteCss: `${i.siteCss}\n.x { color: #ff7a5c; }` }),
      'docs/site/styles.css contains colour literals: #ff7a5c',
    ],
    [
      'a product page token it does not copy',
      (i) => ({ ...i, siteCss: `${i.siteCss}\n.x { color: var(--positive); }` }),
      'docs/site/styles.css uses tokens it does not copy: --positive',
    ],
  ])('fails on %s', (_name, mutate, expected) => {
    const { failures } = auditDesignTokens(mutate(repo));
    expect(failures.join('\n')).toContain(expected);
  });
});
