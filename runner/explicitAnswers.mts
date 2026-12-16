import type { Locator } from 'playwright';

/** An answer explicitly supplied for this particular application. */
export interface ExplicitFormAnswer { question: string; answer: string }
const normalize = (text: string) => text.replace(/✱|\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Fill only uniquely matched Lever questions and unique exact options; leave everything else untouched. */
export async function fillExplicitLeverAnswers(scope: Locator, answers: ExplicitFormAnswer[]): Promise<number> {
  if (!Array.isArray(answers) || answers.length > 50) return 0;
  const labels = scope.locator('.application-label .text');
  const count = await labels.count();
  let filled = 0;
  for (const entry of answers) {
    if (!entry || typeof entry.question !== 'string' || typeof entry.answer !== 'string') continue;
    const question = normalize(entry.question);
    const answer = normalize(entry.answer);
    if (!question || !answer || question.length > 2000 || entry.answer.length > 10000) continue;
    const matches: number[] = [];
    for (let i = 0; i < count; i++) {
      const label = labels.nth(i);
      if (await label.isVisible() && normalize(await label.innerText()) === question) matches.push(i);
    }
    if (matches.length !== 1) continue;
    const group = labels.nth(matches[0]).locator('xpath=../..');
    // Do not fill optional demographic surveys, even if a question happens to match.
    if (await group.locator('xpath=ancestor::*[contains(@class,"countrySurvey")]').count()) continue;
    const radios = group.locator('input[type="radio"]');
    if (await radios.count()) {
      if ((await radios.evaluateAll((els) => els.some((el) => (el as HTMLInputElement).checked)))) continue;
      const candidates: number[] = [];
      for (let i = 0; i < await radios.count(); i++) {
        const radio = radios.nth(i);
        if (normalize((await radio.getAttribute('value')) ?? '') === answer && await radio.isEnabled()) candidates.push(i);
      }
      if (candidates.length === 1) { await radios.nth(candidates[0]).check(); filled++; }
      continue;
    }
    const inputs = group.locator('textarea:visible,input[type="text"]:visible');
    if (await inputs.count() !== 1) continue;
    const input = inputs.first();
    if (!(await input.isEnabled()) || (await input.inputValue()).trim()) continue;
    await input.fill(entry.answer); filled++;
  }
  return filled;
}
