import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { formStepKey } from '../runner/formStepKey.mts';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<main><h1>Contact</h1><input type="email" name="email"></main>');
  const contact = await formStepKey(page, page.locator('main'), 'Contact');
  await page.setContent('<main><h1>Personal details</h1><input type="text" name="first_name"><input type="text" name="last_name"></main>');
  const personal = await formStepKey(page, page.locator('main'), 'Personal details');
  assert.notEqual(contact, personal, 'email and name pages must be separate fill steps');
  await page.locator('input[name=first_name]').fill('Candidate');
  const personalAfterTyping = await formStepKey(page, page.locator('main'), 'Personal details');
  assert.equal(personal, personalAfterTyping, 'step identity must not change as values are entered');
  await page.setContent('<main><h1>Additional details</h1><textarea name="portfolio"></textarea></main>');
  const additional = await formStepKey(page, page.locator('main'), 'Additional details');
  assert.notEqual(personal, additional);
  console.log('ATS form-step identity tests passed.');
} finally {
  await browser.close();
}
