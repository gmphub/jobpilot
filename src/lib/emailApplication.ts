import type { Job } from '../types';
import type { AgentRow } from './agentQueue';
import { safeListingUrl } from './jobLinks';

export function needsEmployerLink(row: AgentRow) {
  return row.state === 'blocked' && row.reason.startsWith('Verify and save the exact employer link');
}

// Contact, accommodation and privacy addresses are not application instructions.
// Some public feeds strip the recipient entirely. Never derive one from the text.
export function byEmailOnly(text: string) {
  const copy = text.replace(/\s+/g,' ');
  const negative = /\b(?:don['’]t|cannot|can['’]t|never|not|no) (?:please )?(?:apply|e-?mail|accept (?:applications?|cvs?|resumes?)|send (?:your|a|the|cv|resume)|submit)\b/i;
  const rejected = /\b(?:applications? (?:by|via) e-?mail|e-?mail applications?) (?:are not|will not|cannot|won['’]t)\b/i;
  const alternative = /\b(?:apply (?:online|here)|(?:application|online|submission) (?:form|portal)|(?:via|through|on) (?:our |the )?(?:careers? )?(?:website|portal|site)|or (?:apply|submit|use|online))\b/i;
  if (negative.test(copy) || rejected.test(copy) || alternative.test(copy)) return false;
  if (/\b(?:send|submit|e-?mail) (?:your |a )?(?:cv|résumé|resume)(?: and (?:a |your )?cover letter)? (?:by |via )?(?:e-?mail )?to\s*:?\s*[^\s@]+@/i.test(copy)) return true;

  if (/\b(?:apply|submit your application|send your (?:application|cv|résumé|resume)) (?:by|via) e-?mail\b/i.test(copy) ||
      /\b(?:applications? (?:are |must be )?(?:accepted|submitted|sent) (?:only )?(?:by|via) e-?mail|applications? (?:by|via) e-?mail only|e-?mail applications? only)\b/i.test(copy) ||
      /\b(?:to apply,? (?:please )?e-?mail (?:us|your|a|the)|e-?mail your (?:application|cv|résumé|resume) to)\b/i.test(copy)) return true;

  return /\be-?mail (?:these|your answers) to\b/i.test(copy) &&
    /\byour application (?:comes|arrives) (?:by|via) e-?mail\b/i.test(copy);
}

export function subjectLine(text: string) {
  if (/^\s*(?:to|cc|bcc|reply-to|from)\s*:/im.test(text)) return;
  const subjects = new Set<string>();
  const explicit = /\b(?:with|use|using)\s+["“‘']([^"”’'\r\n]+)["”’']\s+as (?:the |your )?(?:e-?mail )?subject(?: line)?\b/gi;
  const labelled = /\bsubject(?: line)?(?:[ \t]*:[ \t]*([^\r\n]+)|[ \t]+["“‘']([^"”’'\r\n]+)["”’'])/gi;
  for (const match of [...text.matchAll(explicit), ...text.matchAll(labelled)]) {
    const subject = (match[1] ?? match[2]).trim().replace(/^["“‘'](.+)["”’']\.?$/, '$1');
    // Plain display text only. Omit links, addresses, headers and control characters.
    if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &(),+#/–—-]{0,89}$/u.test(subject)) return;
    subjects.add(subject);
  }
  if (subjects.size === 1) return [...subjects][0];
}

/** Presentation only. Preserve the blocked queue entry and its original reason. */
export function emailApplication(row: AgentRow, job?: Job) {
  if (!needsEmployerLink(row) || !job || row.questions?.length || job.applyUrl || job.applicationUrl ||
      job.id !== row.jobId || job.url !== row.url || job.company !== row.company || job.title !== row.title ||
      !job.description || !byEmailOnly(job.description)) return;
  const listing = safeListingUrl(job.url);
  return {
    listing: listing && listing === job.url && !new URL(listing).port ? listing : undefined,
    subject: subjectLine(job.description)
  };
}
