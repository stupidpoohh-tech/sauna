/**
 * Join class names. For a small set of conflicting utilities (display, width, height, padding,
 * radius, gap) the LAST one wins per variant, so a `className` passed to a component reliably
 * overrides the component's defaults (`w-full` + `w-auto` → `w-auto`).
 */
const DISPLAY = new Set(['hidden', 'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'contents']);
const GROUPS: [RegExp, string][] = [
  [/^w-/, 'w'],
  [/^h-/, 'h'],
  [/^min-w-/, 'min-w'],
  [/^max-w-/, 'max-w'],
  [/^px-/, 'px'],
  [/^py-/, 'py'],
  [/^pl-/, 'pl'],
  [/^pr-/, 'pr'],
  [/^gap-/, 'gap'],
  [/^rounded(-(none|sm|md|lg|xl|2xl|full))?$/, 'rounded'],
];

function groupOf(cls: string): string | null {
  const i = cls.lastIndexOf(':');
  const variant = i >= 0 ? cls.slice(0, i + 1) : '';
  const base = i >= 0 ? cls.slice(i + 1) : cls;
  if (DISPLAY.has(base)) return variant + 'display';
  for (const [re, g] of GROUPS) if (re.test(base)) return variant + g;
  return null;
}

export function cn(...parts: (string | false | null | undefined)[]): string {
  const tokens = parts.filter(Boolean).join(' ').split(/\s+/).filter(Boolean);
  const lastIndex = new Map<string, number>();
  tokens.forEach((t, i) => {
    const g = groupOf(t);
    if (g) lastIndex.set(g, i);
  });
  return tokens
    .filter((t, i) => {
      const g = groupOf(t);
      return !g || lastIndex.get(g) === i;
    })
    .join(' ');
}
