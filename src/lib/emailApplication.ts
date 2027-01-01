import type { Job } from '../types';
import type { AgentRow } from './agentQueue';
import { safeListingUrl } from './jobLinks';

export function needsEmployerLink(row: AgentRow) {
  return row.state === 'blocked' && row.reason.startsWith('Verify and save the exact employer link');
}

// Contact, accommodation and privacy addresses are not application instructions.
// Some public feeds strip the recipient entirely. Never derive one from the text.
// Only a single, complete CV + portfolio instruction. Phone/chat
// alternatives are never used. A second recipient or ask defeats the match.
export const portfolioInstruction = /\bhow to apply\s*:? send your cv and (?:design )?portfolio via any of the channels below: e-?mail: ([\w.+-]+@[\w.-]+)(?: whatsapp(?:\/telegram)?: \+[\d -]{6,23})?(?: wechat: [\w-]{1,60})?\.?$/i;

export function byEmailOnly(text: string) {
  const copy = text.replace(/\s+/g,' ');
  // A matching address cannot override a prohibition or prove an invitation.
  // Limit modifiers to the same sentence so unrelated requirements such as
  // "No prior experience required." do not suppress a valid application.
  const negative = /\b(?:don['’]t|cannot|can['’]t|never|not|no longer|won['’]t|unable to|refrain from|avoid)\b[^.!?;]{0,120}\b(?:apply|applying|e-?mail(?:ing)?|accept(?:ing)? (?:new |any |unsolicited )?(?:applications?|cvs?|resumes?)|send(?:ing)? (?:your|a|the|cv|resume)|submit(?:ting)?)\b/i;
  const rejected = /\b(?:no (?:e-?mail|(?:applications?|submissions?) (?:by|via) e-?mail)|(?:(?:applications?|submissions?) (?:by|via) e-?mail|e-?mail (?:applications?|submissions?)) (?:(?:are|will|can) (?:not|no longer)|are (?:closed|prohibited)|cannot|won['’]t))\b/i;
  const conditional = /\b(?:(?:if|once|when|until|unless|after|only|upon|before)\b[^.!?;]{0,72}\b(?:asked|invited|requested|approved|contacted|shortlisted|selected|screened|authori[sz]ed)|(?:upon|on|by) (?:request|invitation)|(?:shortlisted|selected|invited) (?:applicants?|candidates?))\b[^.!?;]{0,100}\b(?:apply|send|submit|e-?mail)\b/i;
  const alternative = /\b(?:apply (?:online|here)|(?:application|online|submission) (?:form|portal)|(?:via|through|on) (?:our |the )?(?:careers? )?(?:website|portal|site)|or (?:apply|submit|use|online))\b/i;
  if (negative.test(copy) || rejected.test(copy) || conditional.test(copy) || alternative.test(copy)) return false;
  if (portfolioInstruction.test(copy.trim()) && copy.split('@').length===2) return true;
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
