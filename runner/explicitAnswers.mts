import type { Locator } from 'playwright';

/** An answer the owner entered for this particular application. */
export interface ExplicitFormAnswer {
  question: string;
  answer: string;
}

const normalize = (text: string) =>
  text.replace(/✱|\*/g, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en');

const sensitiveQuestion =
  /\b(?:gender|sex(?:ual)? orientation|race|ethnic(?:ity)?|hispanic|latino|transgender|veteran|armed forces|disabilit(?:y|ies)|pronouns?|date of birth|marital status|religion|national origin|age)\b/i;

/**
 * Fill only one uniquely matching Lever question with an exact answer.
 * Existing values, ambiguous labels and optional demographic questions remain untouched.
 * This function never submits or advances the form.
 */
export async function fillExplicitLeverAnswers(
  scope: Locator,
  answers: ExplicitFormAnswer[]
): Promise<number> {
  if (!Array.isArray(answers) || answers.length > 50) return 0;

  const labels = scope.locator('.application-label .text');
  const labelCount = await labels.count();
  let filled = 0;

  for (const entry of answers) {
    if (!entry || typeof entry.question !== 'string' || typeof entry.answer !== 'string') continue;
    if (!entry.question.trim() || !entry.answer.trim()) continue;
    if (entry.question.length > 2000 || entry.answer.length > 10000) continue;

    const question = normalize(entry.question);
    const answer = normalize(entry.answer);
    if (!question || !answer || sensitiveQuestion.test(question)) continue;

    const matches: number[] = [];
    for (let i = 0; i < labelCount; i++) {
      const label = labels.nth(i);
      if (await label.isVisible() && normalize(await label.innerText()) === question) matches.push(i);
    }
    if (matches.length !== 1) continue;

    const label = labels.nth(matches[0]);
    const group = label.locator('xpath=../..');
    if (await group.locator('xpath=ancestor-or-self::*[contains(concat(" ", normalize-space(@class), " "), " countrySurvey ")]').count()) continue;

    const radios = group.locator('input[type="radio"]');
    const radioCount = await radios.count();
    if (radioCount) {
      if (await radios.evaluateAll((els) => els.some((el) => (el as HTMLInputElement).checked))) continue;
      const candidates: number[] = [];
      for (let i = 0; i < radioCount; i++) {
        const radio = radios.nth(i);
        const value = normalize((await radio.getAttribute('value')) ?? '');
        if (value === answer && await radio.isEnabled()) candidates.push(i);
      }
      if (candidates.length === 1) {
        await radios.nth(candidates[0]).check();
        filled++;
      }
      continue;
    }

    const selects = group.locator('select:visible');
    if (await selects.count() === 1) {
      const select = selects.first();
      if (!(await select.isEnabled()) || (await select.inputValue()).trim()) continue;
      const options = await select.locator('option').evaluateAll((els) =>
        els.map((el) => ({
          value: (el as HTMLOptionElement).value,
          label: (el.textContent ?? '').trim()
        }))
      );
      const candidates = options.filter((option) =>
        normalize(option.label) === answer || normalize(option.value) === answer
      );
      if (candidates.length === 1) {
        await select.selectOption(candidates[0].value);
        filled++;
      }
      continue;
    }

    const inputs = group.locator('textarea:visible,input[type="text"]:visible');
    if (await inputs.count() !== 1) continue;
    const input = inputs.first();
    if (!(await input.isEnabled()) || (await input.inputValue()).trim()) continue;
    await input.fill(entry.answer);
    filled++;
  }

  return filled;
}
