import type { Job } from '../types';
import { normalize, stripHtml } from './text';

interface Clause { text: string; weight: number }

const required = /\b(?:required|requirements?|must|essential|mandatory|minimum qualifications?|you (?:will )?need|proficien(?:t|cy) in)\b/i;
const desired = /\b(?:preferred|desired|desirable|optional|nice[ -]to[ -]have|bonus|a plus|an advantage|ideally)\b/i;
const duties = /\b(?:duties|responsibilities|what you(?:['’]ll| will) do|you(?:['’]ll| will)|your role)\b/i;
const heading = /^(?:required|preferred|desired|essential|requirements?|(?:minimum |required |preferred |desired |basic )?(?:skills?|qualifications?|experience)|must[ -]haves?|nice[ -]to[ -]haves?|responsibilities|duties|about (?:the role|you|us)|what (?:you(?:['’]ll| will) do|we offer|we(?:['’]re| are) looking for)|benefits?|perks?|compensation|how to apply)$/i;
const ignore = /^(?:benefits?|perks?|compensation|what we offer|how to apply|about us)\b/i;
const negative = /\b(?:no (?:prior )?[^.,;]{0,60}(?:required|necessary|needed)|not (?:required|needed|necessary)|without (?:any )?(?:prior )?experience)\b/i;
const boilerplate = /\b(?:equal opportunity|reasonable accommodation|privacy policy|ignore (?:all |any )?(?:previous|prior) instructions|salary range)\b/i;

/** The text is untrusted. It can rank evidence but must never become a claim in a document. */
function clauses(description: string): Clause[] {
  const result: Clause[] = [];
  let section = 2;
  for (const raw of stripHtml(description).split(/\n+|[•;]|[.!?:]\s+/)) {
    const text = raw.replace(/^[\s*–—-]+|[:.\s]+$/g, '');
    if (!text) continue;
    if (heading.test(text)) {
      section = ignore.test(text) ? 0 : desired.test(text) ? 1 : duties.test(text) ? 3 : 4;
      continue;
    }
    if (ignore.test(text) || negative.test(text) || boilerplate.test(text)) continue;
    const weight = desired.test(text) ? 1 : required.test(text) ? 4 : duties.test(text) ? 3 : section;
    if (weight) result.push({ text, weight });
  }
  return result.sort((a, b) => b.weight - a.weight);
}

export function postingRequirements(job: Job): string[] {
  return clauses(job.description).map(item => item.text);
}

// Keep short technical terms as whole tokens. "AI" must never match "training".
// Only normalize spelling variants and equivalent terms, not distinct products.
function words(text: string) {
  return normalize(text)
    .replace(/\blearning management systems?\b/g, 'lms')
    .replace(/\buser experience\b/g, 'ux')
    .replace(/\buser interface\b/g, 'ui')
    .replace(/\bartificial intelligence\b/g, 'ai')
    .replace(/\buser[ -]cent(?:er|re)d\b/g, 'user centred')
    .replace(/\blearner experiences?\b/g, 'learning experience')
    .replace(/\b(locali|organi)z/g, '$1s')
    .match(/[\p{L}\p{N}]+(?:\+\+|#)?/gu) ?? [];
}

const generic = new Set(('about across also along and are background based build building can candidate create creating ' +
  'deliver develop developing experience have hiring include includes including into job join knowledge looking make more most ' +
  'must need new other our position provide required role skills strong support team teams that their them these they ' +
  'this through tools using will with work working would year years your').split(' '));

function stem(word: string) {
  return word.length < 5 ? word : word.replace(/ies$/, 'y').replace(/(?<![isu])s$/, '');
}

/** The first occurrence in the highest priority section wins, even if a footer repeats. */
export function postingIndex(job: Pick<Job, 'description' | 'title' | 'tags'>) {
  const sections = clauses(job.description);
  sections.push({ text: job.title, weight: 0.75 }, { text: (job.tags ?? []).join(' '), weight: 0.5 });
  const phrases: { line: string; weight: number }[] = [];
  const tokens = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const { text, weight } of sections) {
    const list = words(text).map(stem);
    phrases.push({ line: ' ' + list.join(' ') + ' ', weight });
    for (const [i, word] of list.entries()) {
      if (generic.has(word) || /^\d+$/.test(word)) continue;
      if (word.length < 4 && !['ai', 'ui', 'ux', 'lms', 'xd', 'lxd', 'c++'].includes(word)) continue;
      if (!tokens.has(word)) tokens.set(word, weight);
      if (i && !generic.has(list[i - 1])) {
        const pair = list[i - 1] + ' ' + word;
        if (!pairs.has(pair)) pairs.set(pair, weight);
      }
    }
  }

  function phrase(term: string) {
    const key = words(term).map(stem).join(' ');
    if (key.length < 2) return 0;
    for (const [i, { line, weight }] of phrases.entries()) {
      const offset = line.indexOf(' ' + key + ' ');
      // Earlier requirements break ties. One whole level always outweighs sequence.
      if (offset >= 0) return weight + 0.2 / (i + 1 + offset / line.length);
    }
    return 0;
  }

  function hits(text: string) {
    const hits = new Map<string, number>();
    const list = words(text);
    for (const [i, token] of list.entries()) {
      const weight = tokens.get(stem(token));
      if (!weight) continue;
      const pair = i ? pairs.get(stem(list[i - 1]) + ' ' + stem(token)) : 0;
      hits.set(token, Math.max(hits.get(token) ?? 0, weight + (pair ?? 0)));
    }
    return [...hits.entries()].sort((a, b) => b[1] - a[1]);
  }

  function rank(items: string[]) {
    return items.map(value => {
      const exact = phrase(value);
      const related = hits(value)[0]?.[1] ?? 0;
      return { value, exact, score: Math.max(exact * 2.5, related) };
    }).sort((a, b) => b.score - a.score);
  }

  return { phrase, hits, rank };
}
