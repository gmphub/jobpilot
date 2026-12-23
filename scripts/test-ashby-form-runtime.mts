import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { fillAshbyForm } from '../runner/ashby.mts';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(`
    <form id="application">
      <div>
        <span id="email-label">Email address</span>
        <span id="email-help">Used for application updates</span>
        <input type="email" aria-labelledby="email-label email-help">
      </div>
      <label>First name<input name="firstName"></label>
      <label>Last name<input name="lastName"></label>
      <label>Preferred First Name<input name="preferredFirstName"></label>
      <label>Phone country code<select name="phoneCountryCode"><option value="+1" selected>United States +1</option><option value="+39">Italy +39</option></select></label>
      <label>Phone number<input type="tel" name="phone"></label>
      <label>Portfolio<input type="url" name="portfolio" required></label>
      <label>Have you previously worked with anyone from Laminar Projects or Shape Construction? (Please specify their name and role if applicable.)<textarea name="referral"></textarea></label>

      <fieldset>
        <legend>Are you authorized to work?</legend>
        <label><input type="radio" name="auth" value="Yes"> Yes</label>
        <label><input type="radio" name="auth" value="No"> No</label>
      </fieldset>

      <label for="country">Country of residence
        <select id="country" name="country">
          <option value="">Select one</option>
          <option value="Italy">Italy</option>
          <option value="Germany">Germany</option>
        </select>
      </label>

      <div>
        <span id="why-label">Describe relevant experience</span>
        <span id="why-help">A short factual description</span>
        <textarea aria-labelledby="why-label why-help"></textarea>
      </div>

      <label>Why are you interested in this role?<textarea name="motivation"></textarea></label>

      <div>
        <span id="cv-label">CV</span>
        <span id="cv-help">Upload your CV as a PDF</span>
        <input type="file" aria-labelledby="cv-label cv-help" accept="application/pdf">
      </div>

      <button type="submit">Submit application</button>
    </form>
    <script>
      document.querySelector('#application').addEventListener('submit', event => {
        event.preventDefault();
        document.body.dataset.submitted = 'true';
      });
    </script>
  `);

  const report = await fillAshbyForm(
    page,
    {
      name: 'Test Person',
      firstName: 'Test',
      lastName: 'Person',
      preferredFirstName: 'Test',
      country: 'Italy',
      email: 'person@fixturelabs.org',
      phone: '+39 333 123 4567',
      location: 'Italy',
      linkedin: 'https://www.linkedin.com/in/test',
      portfolio: 'design-studio.org/work · classes.org/free'
    },
    [
      { question: 'Are you authorized to work?', answer: 'No' },
      { question: 'Describe relevant experience', answer: 'I design and evaluate digital learning.' }
    ],
    {
      fileName: 'owner-cv.pdf',
      buffer: Buffer.from('%PDF-1.4\\n% JobPilot test fixture')
    },
    {
      summary: 'Learning experience designer focused on digital learning, curriculum and learner-centred content.',
      skills: ['Instructional design', 'Learning experience design', 'Curriculum development'],
      tools: ['Articulate Storyline', 'Moodle'],
      languages: [{ name: 'Italian', level: 'Native' }, { name: 'English', level: 'Professional' }],
      experiences: [{ role: 'Learning Experience Designer', organisation: 'Independent', period: '2020–2026', bullets: ['Designed digital learning pathways and reusable instructional content.'] }],
      education: [{ degree: 'Education', institution: 'University', period: '2010–2014' }],
      certifications: [],
      portfolio: 'https://portfolio.example.test',
      linkedin: 'https://www.linkedin.com/in/example',
      targetRole: 'Learning Experience Designer',
      company: 'Example Employer',
      jobDescription: 'Design digital learning.'
    }
  );
  assert.equal(await page.locator('[name=portfolio]').inputValue(), 'https://design-studio.org/work');

  assert.equal(await page.locator('input[type=email]').inputValue(), 'person@fixturelabs.org');
  assert.equal(await page.locator('input[name=firstName]').inputValue(), 'Test');
  assert.equal(await page.locator('input[name=lastName]').inputValue(), 'Person');
  assert.equal(await page.locator('input[name=preferredFirstName]').inputValue(), 'Test');
  assert.equal(await page.locator('select[name=phoneCountryCode]').inputValue(), '+39');
  assert.equal(await page.locator('input[name=phone]').inputValue(), '+39 333 123 4567');
  assert.equal(await page.locator('input[name=auth][value=No]').isChecked(), true);
  assert.equal(await page.locator('input[name=auth][value=Yes]').isChecked(), false);
  assert.equal(await page.locator('select[name=country]').inputValue(), 'Italy');
  assert.equal(await page.locator('textarea[aria-labelledby]').inputValue(), 'I design and evaluate digital learning.');
  assert.equal(await page.locator('textarea[name=referral]').inputValue(), '', 'full-name answer must not be reused for a colleague question');
  assert.ok((await page.locator('textarea[name=motivation]').inputValue()).includes('Learning Experience Designer'),
    'Ashby narrative fields are drafted from the supplied professional context');
  assert.equal(report.answerEvidence.length, 1, 'contextual narrative answer is recorded as evidence');
  assert.equal(report.answerEvidence[0].confidence, 'medium');
  assert.deepEqual(
    await page.locator('input[type=file]').evaluate(el =>
      Array.from((el as HTMLInputElement).files ?? [], file => file.name)
    ),
    ['owner-cv.pdf']
  );
  assert.deepEqual(report.uploads, ['owner-cv.pdf']);
  assert.ok(report.filled.length >= 7, 'identity and approved answers should be filled');
  assert.notEqual(await page.locator('form').getAttribute('data-submitted'), 'true');

  // Ashby may embed the live form in an iframe. The runner must fill the selected frame,
  // and support ARIA textbox/contenteditable controls without touching the parent page.
  await page.setContent('<iframe title="Ashby application" srcdoc="<label>Email address<input type=email></label><div role=textbox aria-label=\'Why are you interested in this role?\' contenteditable=true></div>"></iframe>');
  const ashbyFrame = page.frames().find((frame) => frame !== page.mainFrame());
  assert.ok(ashbyFrame, 'Ashby iframe fixture exists');
  const frameReport = await fillAshbyForm(
    ashbyFrame!,
    { name: 'Frame Person', email: 'frame@fixturelabs.org' },
    [],
    undefined,
    {
      summary: 'Learning experience designer focused on digital learning and curriculum.',
      skills: ['Instructional design', 'Curriculum development'],
      tools: ['Moodle'],
      languages: [{ name: 'Italian', level: 'Native' }],
      experiences: [{ role: 'Learning Designer', organisation: 'Independent', period: '2020–2026', bullets: ['Designed digital learning pathways.'] }],
      education: [],
      certifications: [],
      portfolio: '',
      linkedin: '',
      targetRole: 'Learning Experience Designer',
      company: 'Example Employer',
      jobDescription: 'Design learning.'
    }
  );
  assert.equal(await ashbyFrame!.locator('input[type=email]').inputValue(), 'frame@fixturelabs.org');
  assert.ok((await ashbyFrame!.locator('[role=textbox]').textContent()).includes('Learning Experience Designer'));
  assert.equal(frameReport.answerEvidence.length, 1);

  // A second fixture proves existing user-entered values and attachments are never overwritten.
  await page.setContent(`
    <form>
      <label>First name<input name="firstName" value="Existing"></label>
      <label>Country of residence
        <select name="country"><option value="Germany" selected>Germany</option><option value="Italy">Italy</option></select>
      </label>
      <fieldset><legend>Are you authorized to work?</legend>
        <label><input type="radio" name="auth" value="Yes" checked> Yes</label>
        <label><input type="radio" name="auth" value="No"> No</label>
      </fieldset>
      <label>CV<input type="file" name="resume"></label>
    </form>
  `);
  await page.locator('input[type=file]').setInputFiles({
    name: 'existing-cv.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\\n% Existing file')
  });
  const preserve = await fillAshbyForm(
    page,
    { name: 'New Person', email: 'new@example.org' },
    [
      { question: 'First name', answer: 'New' },
      { question: 'Country of residence', answer: 'Italy' },
      { question: 'Are you authorized to work?', answer: 'No' }
    ],
    {
      fileName: 'owner-cv.pdf',
      buffer: Buffer.from('%PDF-1.4\\n% New file')
    }
  );
  assert.equal(await page.locator('input[name=firstName]').inputValue(), 'Existing');
  assert.equal(await page.locator('select[name=country]').inputValue(), 'Germany');
  assert.equal(await page.locator('input[name=auth][value=Yes]').isChecked(), true);
  assert.equal(await page.locator('input[name=auth][value=No]').isChecked(), false);
  assert.deepEqual(
    await page.locator('input[type=file]').evaluate(el =>
      Array.from((el as HTMLInputElement).files ?? [], file => file.name)
    ),
    ['existing-cv.pdf']
  );
  assert.ok(preserve.warnings.some(item => /preserved/i.test(item)));
  assert.deepEqual(preserve.uploads, []);

  console.log('Ashby behavioral tests passed: identity, split names, ARIA labels, approved answers, exact options, CV upload, preservation of existing values/files, no submit.');
} finally {
  await browser.close();
}
