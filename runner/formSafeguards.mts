export const priorApplication = new RegExp([
  /\b(?:(?:already|previously) (?:applied|submitted|(?:received|have|sent) (?:an?|your) application)|duplicate application|application already exists)\b/,
  /\bapplication from you (?:(?:has|had) already been|was already) received\b/,
  /\byou(?: have|['’]ve) already been submitted for this (?:job|position|role|vacancy|opening)\b/,
  // Some portals display only a date and "You applied for this job".
  // Avoid treating screening questions and conditional statements as receipts.
  /(?<!\b(?:if|whether|when|once|unless|before|after|have|had|why|where) )\byou(?: have|['’]ve)? applied (?:for|to) this (?:job|position|role|vacancy|opening)\b(?!\s*\?)/
].map(pattern => pattern.source).join('|'), 'i');

// A standalone thank-you can precede a failure, pending verification or a
// duplicate notice. Once reserved, none of these states may be auto-retried.
export function conflictingText(content: string) {
  const text = content.replace(/\s+/g,' ');
  return priorApplication.test(text) ||
    /\b(?:application (?:failed|is (?:incomplete|not complete|pending verification))|submission failed|please try again|something went wrong)\b/i.test(text) ||
    /\b(?:application|submission) (?:is|was|remains|has been) (?:unsuccessful|pending|(?:saved|stored) as (?:a )?draft)\b/i.test(text) ||
    /\b(?:error|problem|issue|failure)\b[^.!?]{0,80}\b(?:submitting|sending|processing|saving) (?:the |your )?application\b/i.test(text) ||
    /\b(?:(?:could|can|did|was|were|is|has|have|had) not|(?:could|did|was|were|is|has|have|had)n['’]t|cannot|can['’]t|failed to|unable to|(?:application|submission) not) (?:yet )?(?:be |been )?(?:successfully )?(?:submit(?:ted)?|send|sent|received?|process(?:ed)?|saved?|record(?:ed)?)\b/i.test(text) ||
    /\b(?:e-?mail(?: address)?|account) (?:verification (?:is )?required|must be verified)\b/i.test(text) ||
    /\b(?:verify|confirm|validate) your (?:e-?mail(?: address)?|account) (?:to |before (?:(?:we|you) can )?)(?:finish|complete|submit|process)\b/i.test(text) ||
    /\b(?:complete|finish|confirm) your application\b/i.test(text);
}

export function declaresConsent(text: string) {
  const prose = text.replace(/\s+/g,' ');
  return /\b(?:i (?:hereby )?understand|(?:i|you) (?:hereby |explicitly |solemnly )?(?:agree|accept|acknowledge|certify|consent|declare|attest|confirm|authori[sz]e|waive|affirm|swear))\b/i.test(prose) ||
    /\b(?:by (?:clicking|applying|continuing|sending)|submitting|submission of)\b[^.!?]{0,150}\b(?:consent|agree|agreement|certify|certification|authori[sz]e|authori[sz]ation|acknowledge|acknowledgement|acknowledgment|accept|acceptance|attest|attestation|declare|declaration|allow (?:us|the employer)|grant (?:us )?permission|give (?:us )?permission|permit us)\b/i.test(prose) ||
    /\b(?:dichiaro|confermo|acconsento|autorizzo|accetto|attesto)\b/i.test(prose);
}
