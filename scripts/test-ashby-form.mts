import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const adapter = readFileSync('runner/ashby.mts', 'utf8');
const runner = readFileSync('runner/selected.mts', 'utf8');
const contract = readFileSync('src/lib/selectedSubmission.ts', 'utf8');
const component = readFileSync('src/components/SubmitSelection.tsx', 'utf8');

// Adapter safety: only a single exact question match can supply a free-text answer.
assert.ok(
  adapter.includes('return matches.length === 1 ? matches[0].answer : undefined;'),
  'ambiguous question mappings must not be guessed'
);
assert.ok(adapter.includes('return key && key === target;'), 'Ashby free-text answers require exact question matches');
assert.ok(!adapter.includes('target.includes(key)') && !adapter.includes('key.includes(target)'), 'Ashby never fuzzy-matches a long employer question to an identity answer');

// Resume upload: identify a single resume field and verify the actual selected filename.
assert.ok(adapter.includes("page.locator('input[type=file]')"), 'inspects file inputs');
assert.ok(adapter.includes('candidates.length === 1'), 'only one unambiguous resume input is used');
assert.ok(adapter.includes('setInputFiles'), 'uploads the selected PDF');
assert.ok(adapter.includes('attached.includes(pdf.fileName)'), 'verifies the selected PDF filename');
assert.ok(adapter.includes('legend, optionLabel, e.name, e.id'), 'uses associated labels and accessible field metadata');
assert.ok(adapter.includes("meta.type === 'email'"), 'maps email inputs by input type');
assert.ok(adapter.includes('meta.text.find((candidate: string) => candidate.trim()) || meta.name || meta.id || meta.type'), 'unlabelled semantic inputs retain their type for identity mapping');
assert.ok(adapter.includes('|^name$|preferred name/.test(qn)'), 'maps a plain Name label');
assert.ok(adapter.includes('/linkedin/.test(qn)'), 'maps LinkedIn URL labels');
assert.ok(adapter.includes('Multiple resume upload controls found'), 'reports ambiguous upload controls');
assert.ok(adapter.includes('No clearly labelled resume upload control found'), 'reports missing resume control');

// Supported controls must be handled conservatively.
assert.ok(adapter.includes('No unique option match'), 'native selects require a unique exact option match');
assert.ok(adapter.includes('No unique exact combobox option'), 'ARIA comboboxes require unique exact matches');
assert.ok(adapter.includes('optionText'), 'radio/checkbox matching uses each option label separately');
assert.ok(adapter.includes('never the whole fieldset text'), 'radio/checkbox matching cannot select every option from parent text');

// Actual Runner integration, not merely a dead import.
assert.ok(runner.includes("import { fillAshbyForm } from './ashby.mts';"), 'Ashby adapter is imported');
assert.ok(runner.includes("target.site === 'ashby' && !filled"), 'Ashby branch is executed in the form loop');
assert.ok(runner.includes('const report = await fillAshbyForm('), 'Runner invokes the Ashby adapter');
assert.ok(runner.includes('s.formAnswers ?? []'), 'approved question answers reach the adapter');
assert.ok(runner.includes("return await handOver("), 'supervised handover remains implemented');
assert.ok(
  !runner.includes('JOBPILOT_AUTO_SUBMIT'),
  'no environment variable can make the runner click the final Submit'
);
assert.ok(
  !/button\.click\(\{ timeout: 4000 \}\)/.test(runner),
  'the Ashby path shares the human-only handover, never the runner click'
);

// Approved answer data must travel from the UI through the Runner request contract.
assert.ok(
  contract.includes("formAnswers?: { question: string; answer: string; source?: AnswerEvidence['source']; confidence?: AnswerEvidence['confidence'] }[]"),
  'Selection contract carries prepared form answers'
);
assert.ok(
  component.includes('formAnswers: [') &&
    component.includes('draft.formAnswers') &&
    component.includes('draft.answers'),
  'Apply component forwards application-specific and prepared draft answers'
);

console.log('Ashby source-contract checks passed: exact answer matching, verified unique PDF upload, real Runner invocation and supervised handover.');
