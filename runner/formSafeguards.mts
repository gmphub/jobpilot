export const priorApplication = /\b(?:(?:already|previously) (?:applied|submitted|(?:received|have|sent) (?:an?|your) application)|duplicate application|application already exists)\b/i;
// A standalone thank-you can precede a failure, pending verification or a
// duplicate notice. Once reserved, none of these states may be auto-retried.
export function conflictingText(content: string) {
  const text = content.replace(/\s+/g,' ');
  return priorApplication.test(text) ||
    /\b(?:application (?:failed|is (?:incomplete|not complete|pending verification))|submission failed|please try again|something went wrong)\b/i.test(text) ||
    /\b(?:application|submission) (?:is|was|remains|has been) (?:unsuccessful|pending|(?:saved|stored) as (?:a )?draft)\b/i.test(text) ||
    /\b(?:error|problem|issue|failure)\b[^.!?]{0,80}\b(?:submitting|sending|processing|saving) (?:the |your )?application\b/i.test(text) ||
    /\b(?:(?:could|can|did|was|were|has|have) not|cannot|couldn['’]t|wasn['’]t|failed to|unable to) (?:be |been )?(?:submit(?:ted)?|send|sent|received?|process(?:ed)?|saved?|record(?:ed)?)\b/i.test(text) ||
    /\b(?:verify|confirm|validate) your (?:e-?mail|account) (?:address )?to (?:finish|complete|submit)\b|\b(?:complete|finish|confirm) your application\b/i.test(text);
}

export function declaresConsent(text: string) {
  const prose = text.replace(/\s+/g,' ');
  return /\b(?:i (?:hereby )?understand|(?:i|you) (?:hereby |explicitly |solemnly )?(?:agree|accept|acknowledge|certify|consent|declare|attest|confirm|authori[sz]e|waive|affirm|swear))\b/i.test(prose) ||
    /\b(?:by (?:clicking|applying|continuing|sending)|submitting|submission of)\b[^.!?]{0,150}\b(?:consent|agree|agreement|certify|certification|authori[sz]e|authori[sz]ation|acknowledge|acknowledgement|acknowledgment|accept|acceptance|attest|attestation|declare|declaration|allow (?:us|the employer)|grant (?:us )?permission|give (?:us )?permission|permit us)\b/i.test(prose) ||
    /\b(?:dichiaro|confermo|acconsento|autorizzo|accetto|attesto)\b/i.test(prose);
}
