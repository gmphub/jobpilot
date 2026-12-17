import type { Page, Locator } from 'playwright';

/** Stable-enough identity for a visible ATS step; excludes user-entered values. */
export async function formStepKey(page: Page, scope: Locator, formText: string): Promise<string> {
  const fields = await scope
    .locator('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=submit]),textarea,select')
    .evaluateAll((els) => JSON.stringify(els.map((el) => [
      el.tagName,
      (el as HTMLInputElement).type || '',
      (el as HTMLInputElement).name || '',
      el.id || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('placeholder') || ''
    ])));
  return `${await page.evaluate(() => location.pathname)}|${formText.slice(0, 240)}|${fields}`;
}
