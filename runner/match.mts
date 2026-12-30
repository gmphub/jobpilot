/**
 * Question matching for the runner. The answer keys are user-written labels
 * ("Country of residence", "Professional summary"), so matching is exact first,
 * then substring, then token overlap. The page-side script mirrors these
 * scores with data precomputed here (see extras.mts).
 */
const STOP_WORDS = new Set([
  'are', 'you', 'the', 'of', 'for', 'in', 'to', 'a', 'an', 'is', 'do', 'does', 'did', 'have', 'has',
  'with', 'and', 'or', 'your', 'us', 'we', 'it', 'this', 'that', 'on', 'at', 'by', 'be', 'as', 'if', 'any'
]);

export function tokens(text: string): string[] {
  return [
    ...new Set(
      (text || '')
        .toLowerCase()
        .replace(/[^a-z0-9à-ÿ]+/g, ' ')
        .split(' ')
        .filter((token) => token.length > 2 && !STOP_WORDS.has(token))
    )
  ];
}

export interface AnswerMatcher {
  key: string;
  answer: string;
  tokens: string[];
}

// Never infer a different jurisdiction, consent scope, date, pay, or the
// opposite of an approved answer merely because the sentences share tokens.
// extras.mts embeds these same patterns into the in-page matcher.
export const EXACT_QUESTION = /\b(?:authori[sz](?:ed|ation)|legally|right to work|eligible to work|work permit|sponsor(?:s|ship|ed|ing)?|visa|citizenship|nationality|immigration|consent|agree|accept|acknowledge|privacy|declar(?:e|ation)|certify|salary|compensation|pay|hourly rate|availability|available|start date|when can you start|notice period|gender|sex|gender identity|race|ethnicity|veteran|disabilit(?:y|ies)|religion|demographics?|age|date of birth|criminal|conviction|not|never|without)\b/i;
export const BINARY_ANSWER = /^(?:yes|no|true|false)\b/i;
export const QUESTION_MARKS = /^[\s*✱]+|[\s*✱?:]+$/g;
export function exactAnswerOnly(label: string, answer: string) {
  return EXACT_QUESTION.test(label) || BINARY_ANSWER.test(answer.trim());
}

export function buildMatchers(answers: Record<string, string>): AnswerMatcher[] {
  return Object.entries(answers).map(([key, answer]) => ({
    key: key.toLowerCase().replace(/\s+/g, ' ').trim(),
    answer,
    tokens: tokens(key)
  }));
}

/** 10 exact label, 6 label contains the key, 1–4 token overlap (needs 60% of the key's tokens). */
export function scoreAnswerLabel(label: string, matcher: AnswerMatcher): number {
  const normalized = (label || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!normalized || !matcher.key) return 0;
  if (normalized === matcher.key) return 10;
  if (exactAnswerOnly(normalized, matcher.answer) || EXACT_QUESTION.test(matcher.key))
    return normalized.replace(QUESTION_MARKS, '') === matcher.key.replace(QUESTION_MARKS, '') ? 10 : 0;
  // Generic identity labels are only safe on an exact field label; a long employer question
  // mentioning someone's "name" must never receive the applicant's own name as its answer.
  if (/^(?:name|email|phone|location|linkedin|portfolio)$/.test(matcher.key)) return 0;
  if (!matcher.tokens.length) return 0;
  const labelTokens = tokens(label);
  // Whole tokens only: "gender" must not match "transgender".
  if (matcher.tokens.every((token) => labelTokens.includes(token))) return 6;
  const hits = matcher.tokens.filter((token) => labelTokens.includes(token)).length;
  const ratio = hits / matcher.tokens.length;
  return ratio >= 0.6 ? 1 + ratio * 3 : 0;
}

export function bestMatcher(label: string, matchers: AnswerMatcher[]): AnswerMatcher | null {
  let best: AnswerMatcher | null = null;
  let bestScore = 0;
  for (const matcher of matchers) {
    const score = scoreAnswerLabel(label, matcher);
    if (score > bestScore) {
      best = matcher;
      bestScore = score;
    } else if (score && score === bestScore && best?.answer !== matcher.answer) best = null;
  }
  return best;
}

/** 10 exact option, 6 prefix, 4 substring, 1–4 token overlap (needs 75% of the answer's tokens). */
export function scoreOption(option: string, answer: string): number {
  const clean = (value: string) =>
    (value || '').toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const o = clean(option);
  const a = clean(answer);
  if (!o || !a) return 0;
  if (o === a) return 10;
  const prefix = (long: string, short: string) => long.startsWith(short) && (long.length === short.length || long.charAt(short.length) === ' ');
  if (prefix(o, a) || prefix(a, o)) return 6;
  if (` ${o} `.includes(` ${a} `) || ` ${a} `.includes(` ${o} `)) return 4;
  const answerTokens = tokens(a);
  if (!answerTokens.length) return 0;
  const optionTokens = tokens(o);
  const hits = answerTokens.filter((token) => optionTokens.includes(token)).length;
  const ratio = hits / answerTokens.length;
  return ratio >= 0.75 ? 1 + ratio * 3 : 0;
}
