export function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Single-line plain text for evidence snippets: no tags, and no half tag left by cutting a sentence at a "." inside a URL. */
export function plainEvidence(value?: string): string {
  if (!value) return '';
  return stripHtml(value).replace(/<[^>]*$/, '').replace(/\s+/g, ' ').trim();
}

export function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"');
}

export function tokenize(value: string): string[] {
  return normalize(value)
    .replace(/[^a-z0-9+#./\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

const STOPWORDS = new Set(
  'a an and are as at be been being but by can could do does for from had has have he her his i if in into is it its job just like may more most must my no not of on one or our out over own said she should so some such than that the their them then there these they this those to too up us very was we were what when where which while who why will with would you your'.split(
    ' '
  )
);

export function keywordsFromText(text: string, limit = 40): string[] {
  const counts = new Map<string, number>();
  for (const token of tokenize(text)) {
    if (token.length < 3 || STOPWORDS.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word]) => word);
}

export function includesPhrase(haystack: string, phrase: string): boolean {
  const h = ` ${normalize(haystack).replace(/[^a-z0-9+#./\s-]/g, ' ').replace(/\s+/g, ' ')} `;
  const p = ` ${normalize(phrase).replace(/[^a-z0-9+#./\s-]/g, ' ').replace(/\s+/g, ' ')} `;
  return h.includes(p);
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

export function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .map((word) => (word.length > 2 ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

export function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

export function parseDate(value?: string): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function daysAgo(value?: string): number | undefined {
  const date = parseDate(value);
  if (!date) return undefined;
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000));
}

export function sentenceAround(text: string, index: number): string {
  const start = Math.max(0, text.lastIndexOf('.', index) + 1);
  const end = text.indexOf('.', index);
  return text
    .slice(start, end === -1 ? Math.min(text.length, index + 160) : end + 1)
    .trim()
    .replace(/\s+/g, ' ');
}
