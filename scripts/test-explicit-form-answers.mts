import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { contextualProfessionalAnswer, fillContextualProfessionalAnswers, fillExplicitLeverAnswers } from '../runner/explicitAnswers.mts';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(`<form>
    <div><div class="application-label"><div class="text">Are you authorized in Italy?<span>✱</span></div></div><div class="application-field"><label><input type="radio" name="italy" value="Yes">Yes</label><label><input type="radio" name="italy" value="No">No</label></div></div>
    <div><div class="application-label"><div class="text">Work location?</div></div><div class="application-field"><select name="work"><option value="">Select</option><option value="Europe">Europe</option><option value="US">United States</option></select></div></div>
    <div><div class="application-label"><div class="text">Describe a project</div></div><div class="application-field"><textarea></textarea></div></div>
    <div><div class="application-label"><div class="text">Gender identity</div></div><div class="application-field"><select name="gender"><option value="">Choose</option><option>Man</option></select></div></div>
    <div class="countrySurvey"><div><div class="application-label"><div class="text">Age?</div></div><div class="application-field"><input type="text"></div></div></div>
    <div><div class="application-label"><div class="text">Duplicate?</div></div><div class="application-field"><textarea></textarea></div></div>
    <div><div class="application-label"><div class="text">Duplicate?</div></div><div class="application-field"><textarea></textarea></div></div>
    <div><div class="application-label"><div class="text">Existing answer?</div></div><div class="application-field"><input type="text" value="Keep this"></div></div>
    <div><label for="why">Why are you interested in this role?</label><textarea id="why"></textarea></div>
    <div><label for="about">Tell us about yourself</label><textarea id="about"></textarea></div>
    <div><label for="legal">Are you legally authorized to work in this country?</label><textarea id="legal"></textarea></div>
  </form>`);

  const count = await fillExplicitLeverAnswers(page.locator('body'), [
    { question: 'Are you authorized in Italy?', answer: 'Yes' },
    { question: 'Work location?', answer: 'Europe' },
    { question: 'Describe a project', answer: 'A real project.' },
    { question: 'Gender identity', answer: 'Man' },
    { question: 'Age?', answer: '30' },
    { question: 'Duplicate?', answer: 'must not fill' },
    { question: 'Existing answer?', answer: 'overwrite must not happen' }
  ]);

  assert.equal(count, 3);
  assert.equal(await page.locator('input[name=italy][value=Yes]').isChecked(), true);
  assert.equal(await page.locator('select[name=work]').inputValue(), 'Europe');
  assert.equal(await page.locator('textarea').first().inputValue(), 'A real project.');
  assert.equal(await page.locator('select[name=gender]').inputValue(), '');
  assert.equal(await page.locator('.countrySurvey input').inputValue(), '');
  assert.equal(await page.locator('textarea').nth(1).inputValue(), '');
  assert.equal(await page.locator('textarea').nth(2).inputValue(), '');
  assert.equal(await page.locator('input[value="Keep this"]').inputValue(), 'Keep this');

  const again = await fillExplicitLeverAnswers(page.locator('body'), [
    { question: 'Are you authorized in Italy?', answer: 'No' },
    { question: 'Work location?', answer: 'United States' },
    { question: 'Describe a project', answer: 'overwrite' }
  ]);
  assert.equal(again, 0, 'existing choices and text are never overwritten');

  const context = {
    summary: 'Educator and information designer who builds learner-centred experiences and clear information.',
    skills: ['Learning Experience Design', 'Information Architecture', 'Learner-centred design'],
    tools: ['Figma', 'Adobe XD', 'Photoshop'],
    languages: [{ name: 'Italian', level: 'Native' }, { name: 'Portuguese', level: 'Native' }, { name: 'English', level: 'Native' }],
    experiences: [{
      role: 'Learning Experience Designer',
      organisation: 'Independent practice',
      period: 'Present',
      bullets: ['Designed learner journeys, onboarding, reusable content frameworks and learning pathways; refined them through learner feedback.']
    }],
    education: [{ degree: 'BA (Hons) Graphic Information Design', institution: 'University of Westminster', period: '' }],
    certifications: ['EF SET C1'],
    portfolio: 'https://professorparticular.info/',
    linkedin: 'https://www.linkedin.com/in/professorparticular/',
    targetRole: 'Learning Experience Designer',
    company: 'Fixture Labs',
    jobDescription: 'Design clear learning experiences.'
  };
  assert.equal(contextualProfessionalAnswer('Tell us about yourself', context)?.answer, context.summary);
  assert.match(contextualProfessionalAnswer('Why are you interested in this role?', context)?.answer ?? '', /Learning Experience Designer.*Fixture Labs/);
  assert.match(contextualProfessionalAnswer('What are your key strengths?', context)?.answer ?? '', /Information Architecture/);
  assert.equal(contextualProfessionalAnswer('Are you legally authorized to work in this country?', context), undefined);
  assert.equal(contextualProfessionalAnswer('What salary do you expect?', context), undefined);
  for (const question of [
    'Tell us about yourself and your visa sponsorship needs',
    'Describe your learning design experience and whether you are authorized to work here',
    'What are your key strengths and salary expectations?'
  ]) assert.equal(contextualProfessionalAnswer(question, context), undefined);
  const aiQuestion = 'What AI tools do you currently use in your work, and how have they changed how you operate?';
  assert.equal(contextualProfessionalAnswer(aiQuestion, context), undefined);
  const aiEvidence = 'I use Copilot to draft practice exercises and check each example against lesson objectives.';
  assert.equal(contextualProfessionalAnswer(aiQuestion, {
    ...context, experiences: [{ ...context.experiences[0], bullets: [aiEvidence] }]
  })?.answer, aiEvidence);
  const contextual = await fillContextualProfessionalAnswers(page.locator('body'), context);
  assert.equal(contextual.length, 2, 'only safe generic narrative textareas are completed');
  assert.match(await page.locator('#why').inputValue(), /Fixture Labs/);
  assert.equal(await page.locator('#about').inputValue(), context.summary);
  assert.equal(await page.locator('#legal').inputValue(), '', 'unknown legal declarations stay blank');

  console.log('Explicit and contextual answers passed: evidence-grounded generic narratives are filled while legal and demographic questions remain untouched.');
} finally {
  await browser.close();
}
