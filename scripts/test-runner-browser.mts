import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { APPLY_TAG_SCRIPT, APPLICATION_PAGE_SCRIPT, SUBMISSION_OBSERVER, clickNext, stepScript } from '../runner/apply.mts';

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
