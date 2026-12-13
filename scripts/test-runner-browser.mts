import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { buildExtrasScript } from '../runner/extras.mts';
import { selectDefaultsFromProfile } from '../runner/input.mts';
import { APPLY_TAG_SCRIPT, APPLICATION_PAGE_SCRIPT, SUBMISSION_OBSERVER, clickNext, fillSkillTags, stepScript } from '../runner/apply.mts';

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent('<button>Apply Now</button><input type="text" style="display:none">');
  assert.equal(await page.evaluate(APPLY_TAG_SCRIPT), 'tagged');
  assert.equal(await page.locator('[data-jp-apply="1"]').innerText(), 'Apply Now');
  await page.setContent('<button type="submit">Submit application</button>');
  assert.equal(await page.evaluate(APPLY_TAG_SCRIPT), 'submit-present');
  await page.setContent('<label>Email<input type="email"></label>');
  assert.equal(await page.evaluate(APPLICATION_PAGE_SCRIPT), true);
  await page.setContent('<h1>Please review your profile</h1><button onclick="this.textContent=\'advanced\'">Next</button>');
  assert.equal(await page.evaluate(stepScript('generic')), 'next');
  assert.equal(await clickNext(page, 'generic'), 'next');
  assert.equal(await page.locator('button').innerText(), 'advanced');
  await page.setContent('<h1>Review and submit</h1><button>Submit application</button>');
  assert.equal(await clickNext(page, 'generic'), 'review');
  const defaults = selectDefaultsFromProfile({ location: 'Sennori, Italy', timezone: 'Europe/Rome' }, new Date('2026-07-01T12:00:00Z'));
  assert.equal(defaults.country, 'Italy');
  await page.setContent(`<div><label>Country *</label><select id="country"><option value="">Select country</option><option value="it">Italy</option><option value="fr">France</option></select></div>
  <div><label>Timezone *</label><select id="timezone"><option value="">Select timezone</option><option value="west">UTC+0:00 (UTC/GMT)</option><option value="central">UTC+1:00 (CET/CEST)</option><option value="east">UTC+2:00 (EET/EEST)</option></select></div>
  <div><label>Country of citizenship</label><select id="citizenship"><option value="">Choose</option><option value="it">Italy</option></select></div>`);
  await page.evaluate(buildExtrasScript({ answers: {}, profileDefaults: defaults }));
  assert.equal(await page.locator('#country').inputValue(), 'it');
  assert.equal(await page.locator('#timezone').inputValue(), 'central', 'DST must not choose an adjacent timezone');
  await page.locator('#timezone').selectOption('');
  const winter = selectDefaultsFromProfile({ location: 'Rome, Italy', timezone: 'Europe/Rome' }, new Date('2026-01-01T12:00:00Z'));
  await page.evaluate(buildExtrasScript({ answers: {}, profileDefaults: winter }));
  assert.equal(await page.locator('#timezone').inputValue(), 'central', 'winter selects the same CET/CEST timezone');
  assert.equal(await page.locator('#citizenship').inputValue(), '', 'do not infer citizenship from residence');
  await page.locator('#country').selectOption('fr');
  await page.evaluate(buildExtrasScript({ answers: {}, profileDefaults: defaults }));
  assert.equal(await page.locator('#country').inputValue(), 'fr', 'keep an existing selection');
  assert.equal(selectDefaultsFromProfile({location:'Remote', timezone:'Not/AZone'}).country, undefined);
  await page.setContent('<div><label>Years of Experience *</label><input id="years" type="number" value="0"></div><div><label>Professional Summary *</label><textarea id="summary"></textarea></div>');
  await page.evaluate(buildExtrasScript({ answers: { 'Years of Experience': '25', 'Professional Summary': 'Experienced information designer.' } }));
  assert.equal(await page.locator('#years').inputValue(), '25');
  assert.equal(await page.locator('#summary').inputValue(), 'Experienced information designer.');
  await page.setContent(`<section><label>General Skills *</label><div id="tags"></div><div><input placeholder="Type a skill and press Enter…"><button type="button" onclick="document.querySelector('#tags').textContent += ' '+this.previousElementSibling.value;this.previousElementSibling.value=''">Add</button></div></section>`);
  assert.deepEqual(await fillSkillTags(page, { 'General Skills': 'User-Centred Design|Accessibility' }), ['User-Centred Design', 'Accessibility']);
  assert.deepEqual(await fillSkillTags(page, { 'General Skills': 'User-Centred Design|Accessibility' }), [], 'skills are not duplicated');
  let submissions = 0;
  await page.exposeBinding('__jobpilotSubmission', () => { submissions += 1; });
  await page.setContent('<button type=button>Next</button><button type=button>Submit application</button>');
  await page.evaluate(SUBMISSION_OBSERVER);
  await page.getByText('Next').click();
  assert.equal(submissions, 0, 'next is not a submission');
  await page.getByText('Submit application').click();
  for (let i = 0; i < 50 && !submissions; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(submissions, 1, 'trusted submit click is observed');
  console.log('Runner browser signal checks passed.');
} finally { await browser.close(); }
