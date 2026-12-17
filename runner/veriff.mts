import type { Frame } from 'playwright';
import type { Selection } from '../src/lib/selectedSubmission';

const clean = (s: string) => s.trim().replace(/\s*\*$/, '').toLowerCase();

// Called only for a verified Veriff Greenhouse embed. Never guess a compensation figure.
export async function fillVeriff(frame: Frame, s: Selection) {
  const approved = new Map((s.formAnswers ?? []).map(a => [clean(a.question), a.answer.trim()]));
  const visa = 'Do you require visa sponsorship?';
  const salary = 'Salary expectation (local currency/gross)';
  const location = s.location?.trim() || '';
  const fields = [
    ['Where are you currently located?', location],
    [visa, approved.get(clean(visa)) || approved.get('will you now or in the future require visa sponsorship?')],
    [salary, approved.get(clean(salary))]
  ] as const;
  for (const [name, value] of fields) {
    if (!value) continue;
    const field = frame.getByRole('textbox', { name, exact: true });
    if (await field.count() === 1 && await field.isEditable() && !(await field.inputValue()).trim())
      await field.fill(value, { timeout: 2000 });
  }

  const parts = location.split(',').map(p => p.trim());
  if (parts.length < 2) return;
  const country = parts.at(-1)!;
  const city = parts[0].replace(/\s*\([A-Z]{2}\)$/, '');
  for (const [name, query] of [['Country', country], ['Location (City)', city]]) {
    const input = frame.getByRole('combobox', { name, exact: true });
    if (!query || await input.count() !== 1 || !(await input.isEditable())) continue;
    const existing = (await input.inputValue()).trim();
    if (existing && existing !== location && existing !== query) continue;
    await input.click({ timeout: 2000 });
    await input.fill(query, { timeout: 2000 });
    const options = frame.getByRole('option').filter({ hasText: query });
    await options.first().waitFor({ state: 'visible', timeout: 3500 }).catch(() => {});
    const matches = (await options.allTextContents()).filter(label => {
      const text = clean(label).replace(/\s*\(?\+\d+\)?$/, '').trim();
      if (name === 'Country') return text === clean(country);
      const pieces = text.split(',').map(v => v.trim());
      return pieces[0] === clean(city) && pieces.at(-1) === clean(country);
    });
    if (matches.length === 1) {
      const option = frame.getByRole('option', { name: matches[0], exact: true });
      if (await option.count() !== 1) continue;
      await option.click({ timeout: 2000 });
      if (name === 'Country') {
        const prefix = matches[0].match(/\+\d+/)?.[0];
        const phone = frame.getByRole('textbox', { name: 'Phone', exact: true });
        const digits = s.phone.replace(/[\s()-]/g, '');
        if (prefix && digits.startsWith(prefix) && await phone.count() === 1 && !(await phone.inputValue())) {
          await phone.click();
          await phone.pressSequentially(digits.slice(prefix.length), { delay: 25 });
        }
      }
    } else await input.press('Escape');
  }
}
