import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fillExplicitLeverAnswers } from '../runner/explicitAnswers.mts';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(`<form>
    <div><div class="application-label"><div class="text">Are you authorized in Italy?<span>✱</span></div></div><div class="application-field"><label><input type="radio" name="italy" value="Yes">Yes</label><label><input type="radio" name="italy" value="No">No</label></div></div>
    <div><div class="application-label"><div class="text">Are you authorized in the USA?</div></div><div class="application-field"><label><input type="radio" name="usa" value="Yes">Yes</label><label><input type="radio" name="usa" value="No">No</label></div></div>
    <div><div class="application-label"><div class="text">Describe a project</div></div><div class="application-field"><textarea></textarea></div></div>
    <div class="countrySurvey"><div><div class="application-label"><div class="text">Age?</div></div><div class="application-field"><label><input type="radio" name="age" value="Yes">Yes</label></div></div></div>
    <div><div class="application-label"><div class="text">Duplicate?</div></div><div class="application-field"><textarea></textarea></div></div>
    <div><div class="application-label"><div class="text">Duplicate?</div></div><div class="application-field"><textarea></textarea></div></div>
  </form>`);
  const count = await fillExplicitLeverAnswers(page.locator('body'), [
    { question: 'Are you authorized in Italy?', answer: 'Yes' },
    { question: 'Are you authorized?', answer: 'Yes' },
    { question: 'Describe a project', answer: 'A real project.' },
    { question: 'Age?', answer: 'Yes' },
    { question: 'Duplicate?', answer: 'should not fill' }
  ]);
  assert.equal(count, 2);
  assert.equal(await page.locator('input[name=italy][value=Yes]').isChecked(), true);
  assert.equal(await page.locator('input[name=usa]:checked').count(), 0, 'similar question must not match');
  assert.equal(await page.locator('input[name=age]:checked').count(), 0, 'demographic answer must not be filled');
  assert.equal(await page.locator('textarea').first().inputValue(), 'A real project.');
  assert.equal(await page.locator('textarea').nth(1).inputValue(), '');
  assert.equal(await fillExplicitLeverAnswers(page.locator('body'), [{ question: 'Are you authorized in Italy?', answer: 'No' }, { question: 'Describe a project', answer: 'overwrite' }]), 0, 'never overwrite existing answers');
  console.log('Exact employer answers: matched, ambiguous, similar, demographic and prefilled cases passed.');
} finally { await browser.close(); }
