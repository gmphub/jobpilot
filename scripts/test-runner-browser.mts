import { observeProgress, atInterview, stepKey, waitForTransition } from '../runner/progress.mts';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { buildExtrasScript } from '../runner/extras.mts';
import { bestMatcher, buildMatchers } from '../runner/match.mts';
import { buildStandingFormAnswers } from '../src/lib/formAnswers';
import { buildFillScript } from '../src/lib/atsAutofill';
import { selectDefaultsFromProfile } from '../runner/input.mts';
import { fillWidgetsWithPlaywright } from '../runner/widgetRunner.mts';
import { APPLY_TAG_SCRIPT, APPLICATION_PAGE_SCRIPT, SUBMISSION_OBSERVER, FORM_STATE_SCRIPT, clickNext, fillSkillTags, stepScript } from '../runner/apply.mts';

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const letter = 'To the hiring team,\nThank you for considering my application.';
  const fillLetter = () => page.evaluate(buildExtrasScript({ answers: {}, coverLetter: letter }));
  for (const field of [
    '<label>Cover letter *<textarea></textarea></label>',
    '<textarea aria-label="Letter of motivation" aria-required="true"></textarea>',
    '<span id="heading">Letter of motivation</span><textarea required aria-labelledby="heading"></textarea>'
  ]) {
    await page.setContent(field);
    await fillLetter();
    assert.equal(await page.locator('textarea').inputValue(), letter);
    await page.locator('textarea').fill('Edited by applicant');
    await fillLetter();
    assert.equal(await page.locator('textarea').inputValue(), 'Edited by applicant');
  }
  for (const field of [
    '<label>Cover letter<textarea></textarea></label>',
    '<label>Cover letter (optional)<textarea required></textarea></label>',
    '<label>Cover letter<textarea required placeholder="Optional"></textarea></label>',
    '<label>Cover letter<textarea required maxlength="20"></textarea></label>',
    '<label>Cover letter<textarea required readonly></textarea></label>',
    '<label>Cover letter<textarea required disabled></textarea></label>',
    '<label hidden>Cover letter<textarea required></textarea></label>',
    '<label style="visibility:hidden">Cover letter<textarea required></textarea></label>',
    '<label>Cover letter<textarea required aria-label="Social profile"></textarea></label>',
    '<label>Cover letter<textarea required></textarea></label>'.repeat(2),
    '<label>Cover letter: answer in your own words<textarea required></textarea></label>',
    '<label>Why did you write your cover letter?<textarea required></textarea></label>',
    '<div>Cover letter</div><textarea required></textarea>'
  ]) {
    await page.setContent(field);
    await fillLetter();
    const values = await page.locator('textarea').evaluateAll(elements => elements.map(el => (el as HTMLTextAreaElement).value));
    assert.ok(values.every(value => !value), field);
  }
  await page.setContent('<button>Apply Now</button><input type="text" style="display:none">');
  assert.equal(await page.evaluate(APPLY_TAG_SCRIPT), 'tagged');
  assert.equal(await page.locator('[data-jp-apply="1"]').innerText(), 'Apply Now');
  await page.setContent('<button type="submit">Submit application</button>');
  assert.equal(await page.evaluate(APPLY_TAG_SCRIPT), 'submit-present');
  await page.setContent('<label>Email<input type="email"></label>');
  assert.equal(await page.evaluate(APPLICATION_PAGE_SCRIPT), true);
  await page.setContent('<div role="dialog"><p>3/6 pages</p><p>Work experience</p><button>Next</button></div>');
  const workStep = await stepKey(page);
  await page.setContent('<div role="dialog"><p>3/6 pages</p><p>Required</p><button disabled>Next</button></div>');
  assert.equal(await stepKey(page), workStep);
  await page.setContent('<div role="dialog"><p>4/6 pages</p><p>Education</p><button>Next</button></div>');
  assert.equal(await waitForTransition(page, workStep, 1200), true);
  // Background pagination must never advance while an application dialog is open.
  await page.setContent(`<button onclick="window.wrong=true">Next</button>
    <div role="dialog"><h2>Additional questions</h2>
      <button type="button" onclick="this.parentElement.innerHTML='<h2>Review your application</h2><button onclick=window.wrong=true>Submit application</button>'">Review</button>
    </div>`);
  assert.equal(await clickNext(page, 'generic'), 'next');
  assert.equal(await page.locator('[role=dialog] h2').innerText(), 'Review your application');
  assert.equal(await clickNext(page, 'generic'), 'review');
  assert.equal(await page.evaluate('window.wrong'), undefined);
  for (const html of [
    '<button disabled>Review</button>', '<button>Review and submit</button>',
    '<button aria-label="Review">Send</button>', '<button type="submit">Review</button>',
    '<form><button>Review</button></form>', '<button>Review</button><button>Next</button>',
    '<button>Next</button><div role="dialog">Wait</div>',
    '<button>Review</button><button aria-label="Submit application"></button>',
    '<button>Review</button><button disabled>Submit application</button>'
  ]) {
    await page.setContent(html);
    assert.notEqual(await clickNext(page, 'generic'), 'next', html);
  }
  await page.setContent('<button type="button">Review</button>');
  assert.equal(await page.evaluate(stepScript('generic')), 'next');
  assert.equal(await clickNext(page, 'generic'), 'next');
  await page.setContent('<h1>Please review your profile</h1><button onclick="this.textContent=\'advanced\'">Next</button>');
  assert.equal(await page.evaluate(stepScript('generic')), 'next');
  assert.equal(await clickNext(page, 'generic'), 'next');
  assert.equal(await page.locator('button').innerText(), 'advanced');
  await page.setContent('<h1>Review and submit</h1><button>Submit application</button>');
  assert.equal(await clickNext(page, 'generic'), 'review');
  for (const html of ['<button>Continue to submit</button>', '<button aria-disabled="true">Next</button>', '<button>Next</button><button>Continue</button>', '<button aria-label="Next">Submit application</button>']) {
    await page.setContent(html);
    assert.notEqual(await clickNext(page, 'generic'), 'next');
  }
  await page.setContent('<h1>Please review your profile</h1><button disabled>Next</button>');
  assert.equal(await page.evaluate(stepScript('generic')), 'none');
  await page.setContent('<h1>Review and submit</h1><button>Continue</button>');
  assert.equal(await clickNext(page, 'generic'), 'review');
  await page.setContent('<button>Next</button><button disabled>Submit</button><a href="/apply">Apply</a>');
  assert.equal(await clickNext(page, 'generic'), 'review');
  assert.equal(await page.evaluate(APPLY_TAG_SCRIPT), 'submit-present');
  await page.setContent('<form><button>Apply</button></form>');
  assert.equal(await page.evaluate(APPLY_TAG_SCRIPT), 'none');
  const defaults = selectDefaultsFromProfile({ location: 'Sennori, Italy', timezone: 'Europe/Rome' }, new Date('2026-07-01T12:00:00Z'));
  assert.equal(defaults.country, 'Italy');
  await page.setContent(`<div><label>Country *</label><select id="country"><option value="">Select country</option><option value="it">Italy</option><option value="fr">France</option></select></div>
  <div><label>Timezone *</label><select id="timezone"><option value="">Select timezone</option><option value="west">UTC+0:00 (UTC/GMT)</option><option value="central">UTC+1:00 (CET/CEST)</option><option value="east">UTC+2:00 (EET/EEST)</option></select></div>
  <div><label>Country of citizenship</label><select id="citizenship"><option value="">Choose</option><option value="it">Italy</option></select></div>`);
  await page.evaluate(buildExtrasScript({ answers: {}, profileDefaults: defaults }));
  assert.equal(await page.locator('#country').inputValue(), 'it');
  assert.equal(await page.locator('#timezone').inputValue(), 'central', 'DST must not choose an adjacent timezone');
  await page.setContent(`<form>
    <label>First Name<input name="firstName"></label>
    <label>Last Name<input name="lastName"></label>
    <label>Preferred First Name<input name="preferredFirstName"></label>
    <label>Email<input type="email" name="email"></label>
    <label>Phone country code<select name="phone_country_code"><option value="+1" selected>United States +1</option><option value="+39">Italy +39</option></select></label>
    <label>Phone<input type="tel" name="phone"></label>
    <label>Country<select name="country"><option value="">Select</option><option value="Italy">Italy</option><option value="United States">United States</option></select></label>
  </form>`);
  await page.evaluate(buildFillScript({ ats: 'generic', fields: {
    firstName: 'Gian', lastName: 'Mario', preferredFirstName: 'Gian',
    email: 'gian.mario@studio.it', phone: '+39 333 123 4567', country: 'Italy'
  }, showBanner: false }));
  assert.equal(await page.locator('input[name=firstName]').inputValue(), 'Gian');
  assert.equal(await page.locator('input[name=lastName]').inputValue(), 'Mario');
  assert.equal(await page.locator('input[name=preferredFirstName]').inputValue(), 'Gian');
  assert.equal(await page.locator('input[name=email]').inputValue(), 'gian.mario@studio.it');
  assert.equal(await page.locator('input[name=phone]').inputValue(), '+39 333 123 4567');
  assert.equal(await page.locator('select[name=phone_country_code]').inputValue(), '+39');
  assert.equal(await page.locator('select[name=country]').inputValue(), 'Italy');

  // Restore the timezone/citizenship fixture replaced by the identity-field setContent above.
  await page.setContent(`<div><label>Country *</label><select id="country"><option value="">Select country</option><option value="it">Italy</option><option value="fr">France</option></select></div>
  <div><label>Timezone *</label><select id="timezone"><option value="">Select timezone</option><option value="west">UTC+0:00 (UTC/GMT)</option><option value="central">UTC+1:00 (CET/CEST)</option><option value="east">UTC+2:00 (EET/EEST)</option></select></div>
  <div><label>Country of citizenship</label><select id="citizenship"><option value="">Choose</option><option value="it">Italy</option></select></div>`);
  await page.evaluate(buildExtrasScript({ answers: {}, profileDefaults: defaults }));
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
  await page.setContent(`<label>Have you previously worked with anyone from Laminar Projects or Shape Construction? (Please specify their name and role if applicable.)<textarea id="colleague"></textarea></label>`);
  await page.evaluate(buildExtrasScript({ answers: { 'Name': 'Riley Example', 'Full name': 'Riley Example' } }));
  assert.equal(await page.locator('#colleague').inputValue(), '', 'generic identity answers never populate a colleague/referral question');
  await page.setContent('<label>Name<input id="exact-name"></label>');
  await page.evaluate(buildExtrasScript({ answers: { 'Name': 'Verified Candidate' } }));
  assert.equal(await page.locator('#exact-name').inputValue(), 'Verified Candidate', 'an exact Name field still receives its explicit answer');
  const standing = buildStandingFormAnswers({ standingAnswers: {
    locationEligibility: 'pass', workAuthorisation: 'yes', sponsorshipRequired: false, availability: 'immediate', salaryNotStated: 'proceed'
  } });
  const answers = Object.fromEntries(standing.map(a => [a.question, a.answer]));
  for (const question of [
    'Can you confirm you will NOT require visa sponsorship now or in the future?',
    'Are you legally authorized to work in the country where this job is located (United States)?',
    'When can you start working in Canada?'
  ]) {
    assert.equal(bestMatcher(question, buildMatchers(answers)), null);
    await page.setContent('<select aria-label="' + question + '"><option value="">Select</option><option>Yes</option><option>No</option><option>Immediately</option></select>');
    await page.evaluate(buildExtrasScript({ answers }));
    assert.equal(await page.locator('select').inputValue(), '', question);
  }
  const exact = 'Will you now or in the future require visa sponsorship?';
  await page.setContent('<label>' + exact + ' *<select name="visa"><option value="">Select</option><option>Yes</option><option>No</option></select></label>');
  await page.evaluate(buildExtrasScript({ answers }));
  assert.equal(await page.locator('select').inputValue(), 'No', 'exact sponsorship question stays answerable');
  await page.setContent('<select aria-label="' + exact + '"><option value="">Select</option><option value="No">Yes</option><option>No, I also consent to marketing</option></select>');
  await page.evaluate(buildExtrasScript({ answers }));
  assert.equal(await page.locator('select').inputValue(), '', 'do not expand the scope of consent through a partial option or an internal label');
  for (const [question, count] of [[exact, 1], [exact.replace('require', 'NOT require'), 0]] as const) {
    await page.setContent('<fieldset><legend>' + question + '</legend><label><input type="radio" name="sponsor" value="Y">Yes</label><label><input type="radio" name="sponsor" value="N">No</label></fieldset>');
    await page.evaluate(buildExtrasScript({ answers }));
    assert.equal(await page.locator('input[value=N]:checked').count(), count, question);
    assert.equal(await page.locator('input[value=Y]:checked').count(), 0, question);
  }
  await page.setContent('<input role="combobox" aria-label="' + exact + '"><button type="button" role="option" data-value="No">Yes</button>');
  const ambiguous = await fillWidgetsWithPlaywright(page, answers);
  assert.equal(ambiguous.filled.length, 0, 'widget option values never override the visible answer');
  assert.equal(await page.locator('input').inputValue(), '');
  await page.setContent(`<section><label>General Skills *</label><div id="tags"></div><div><input placeholder="Type a skill and press Enter…"><button type="button" onclick="document.querySelector('#tags').textContent += ' '+this.previousElementSibling.value;this.previousElementSibling.value=''">Add</button></div></section>`);
  assert.deepEqual(await fillSkillTags(page, { 'General Skills': 'User-Centred Design|Accessibility' }), ['User-Centred Design', 'Accessibility']);
  assert.deepEqual(await fillSkillTags(page, { 'General Skills': 'User-Centred Design|Accessibility' }), [], 'skills are not duplicated');
  await page.setContent('<input placeholder="First name">');
  await page.evaluate(buildFillScript({ ats: 'generic', fields: { firstName: 'Test' }, showBanner: false }));
  assert.equal(await page.locator('input').inputValue(), 'Test');
  await page.setContent(`<form>
    <label>Full name<input name="name"></label>
    <label>Have you previously worked with anyone from Laminar Projects or Shape Construction? (Please specify their name and role if applicable.)<textarea name="cards[field5]"></textarea></label>
  </form>`);
  await page.evaluate(buildFillScript({ ats: 'generic', fields: { name: 'Verified Candidate' }, showBanner: false }));
  assert.equal(await page.locator('input[name=name]').inputValue(), 'Verified Candidate');
  assert.equal(await page.locator('textarea[name="cards[field5]"]').inputValue(), '', 'applicant name must not answer a question about a previous colleague');
  await page.setContent('<label>Full name<input name="name"></label><label>Email<input name="email" type="email"></label>');
  await page.evaluate(buildFillScript({ ats: 'generic', fields: { name: 'Riley Example', email: 'riley.example@example.com' }, showBanner: false }));
  assert.equal(await page.locator('input[name=name]').inputValue(), '', 'synthetic names are stripped before autofill');
  assert.equal(await page.locator('input[name=email]').inputValue(), '', 'example-domain emails are stripped before autofill');
  assert.equal(await page.getByText('JobPilot autofill').count(), 0, 'runner does not cover the application');
  assert.ok(await page.evaluate(() => (window as any).__jobpilotAutofillReport), 'report remains available');
  await page.setContent('<h1>Profile</h1><input placeholder="Name"><button disabled>Next</button>');
  const firstStep = await page.evaluate(FORM_STATE_SCRIPT) as { step: string };
  assert.equal(await clickNext(page, 'generic'), 'none');
  await page.locator('button').evaluate((button) => { (button as HTMLButtonElement).disabled = false; });
  assert.equal(await clickNext(page, 'generic'), 'next', 'retry a Next button after it becomes enabled');
  await page.setContent('<h1>Interview</h1><input placeholder="Question"><button>Next</button>');
  const secondStep = await page.evaluate(FORM_STATE_SCRIPT) as { step: string };
  assert.notEqual(firstStep.step, secondStep.step, 'same-URL forms have distinct step identities');
  let submissions = 0;
  await page.exposeBinding('__jobpilotSubmission', () => { submissions += 1; });
  await page.setContent('<button type=button>Next</button><button type=button>Submit application</button>');
  await page.evaluate(SUBMISSION_OBSERVER);
  await page.getByText('Next').click();
  assert.equal(submissions, 0, 'next is not a submission');
  await page.getByText('Submit application').click();
  for (let i = 0; i < 50 && !submissions; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(submissions, 1, 'trusted submit click is observed');
  const live = await browser.newPage();
  const events: string[] = [];
  await live.setContent('<h1>Step 1 Profile</h1><input value="private"><button><span>Next</span></button>');
  const controls: string[] = [];
  await observeProgress(live, message => (message.startsWith('Next:') ? controls : events).push(message));
  const before = await stepKey(live);
  await live.locator('span').click();
  assert.equal(await waitForTransition(live, before, 550), false);
  assert.equal(controls[0], 'Next: enabled, invalid fields: 0');
  assert.deepEqual(events, ['Stage: Step 1 profile', 'Next clicked (trusted)']);
  await live.evaluate(() => {
    document.querySelector('button')!.onpointerdown = event => {
      if (!event.isTrusted) return;
      document.querySelector('button')!.onclick = () => { document.body.innerHTML = '<h1>Step 2 Voice Interview</h1><button>Continue</button>'; };
    };
  });
  assert.equal(await clickNext(live, 'generic'), 'next');
  for (let i = 0; i < 50 && events.length < 5; i++) await live.waitForTimeout(30);
  assert.equal(await waitForTransition(live, before), true);
  assert.equal(events[2], 'Next clicked (runner)');
  assert.equal(events[3], 'Stage changed: Step 1 profile → Step 2 interview');
  assert.match(events[4], /paused/);
  assert.equal(await atInterview(live), true);
  assert.equal(await clickNext(live, 'generic'), 'none');
  await live.goto('data:text/html,<h1>Step 3 Review</h1><button>Submit application</button>');
  for (let i = 0; i < 50 && events.length < 6; i++) await live.waitForTimeout(30);
  assert.equal(events[5], 'Stage changed: Step 2 interview → Step 3 review');
  console.log(events);
  await live.close();
  const statusPage = await browser.newPage();
  const statusEvents: string[] = [];
  await statusPage.setContent('<h1>Step 1 Profile</h1><input required><button disabled>Next</button>');
  await observeProgress(statusPage, message => statusEvents.push(message));
  await statusPage.locator('input').fill('Never log this value');
  await statusPage.locator('button').evaluate(el => el.removeAttribute('disabled'));
  for (let i = 0; i < 50 && !statusEvents.includes('Next: enabled, invalid fields: 0'); i++) await statusPage.waitForTimeout(30);
  assert.ok(statusEvents.includes('Next: disabled, invalid fields: 1'));
  assert.ok(statusEvents.includes('Next: enabled, invalid fields: 0'));
  assert.ok(!statusEvents.join(' ').includes('Never log'));
  await statusPage.close();
  let stalledEvaluations = 0;
  const stalledFrame = {
    isDetached: () => false,
    evaluate: () => { stalledEvaluations++; return new Promise(() => {}); }
  };
  const started = Date.now();
  const stalledReport = await fillWidgetsWithPlaywright({
    url: () => 'about:blank', mainFrame: () => stalledFrame, frames: () => [stalledFrame]
  } as never, {});
  assert.equal(stalledEvaluations, 1, 'exercise the timeout rather than excluding the mock frame');
  assert.deepEqual(stalledReport.filled, []);
  assert.ok(Date.now() - started < 5000, 'unresponsive frame must not hang supervision');
  console.log('Runner browser signal checks passed.');
} finally { await browser.close(); }
