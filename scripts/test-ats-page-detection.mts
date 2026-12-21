import assert from 'node:assert/strict';
import { detectATS, detectATSFromPage } from '../src/lib/applicationAssistant';

// Branded employer careers page embedding Greenhouse: the URL is generic but the rendered page is not.
const veriffBranded = 'https://www.veriff.com/careers/position/8626079002?gh_jid=8626079002';
assert.equal(detectATS(veriffBranded), 'greenhouse');
const embeddedGreenhouse = detectATSFromPage({
  url: veriffBranded,
  html: '<iframe src="https://job-boards.greenhouse.io/embed/job_app?for=veriff&token=123"></iframe>'
});
assert.equal(embeddedGreenhouse, 'greenhouse');

// A custom domain with no canonical URL evidence is detected only from embedded resources.
const custom = 'https://careers.example.test/open-roles/learning-designer';
assert.equal(detectATS(custom), 'generic');
assert.equal(detectATSFromPage({ url: custom, html: '<h1>Learning Designer</h1>' }), 'generic');
assert.equal(
  detectATSFromPage({
    url: custom,
    html: '<form action="https://jobs.lever.co/acme/abc/apply"><input name="name"></form>'
  }),
  'lever'
);
assert.equal(
  detectATSFromPage({
    url: custom,
    html: '<script src="https://jobs.ashbyhq.com/acme/embed.js"></script>'
  }),
  'ashby'
);
assert.equal(
  detectATSFromPage({
    url: custom,
    html: '<a href="https://job-boards.greenhouse.io/acme/jobs/1">Apply on Greenhouse</a><p>greenhouse</p>'
  }),
  'generic',
  'prose and ordinary links must never decide the ATS'
);
assert.equal(
  detectATSFromPage({
    url: custom,
    html: '<iframe src="https://job-boards.greenhouse.io/embed/job_app"></iframe><iframe src="https://jobs.lever.co/acme/apply"></iframe>'
  }),
  'generic',
  'two different embedded vendors is ambiguous'
);
assert.equal(
  detectATSFromPage({
    url: 'https://jobs.lever.co/acme/abc',
    html: '<iframe src="https://job-boards.greenhouse.io/embed/job_app"></iframe>'
  }),
  'lever',
  'canonical URL detection wins over embedded markup'
);
assert.equal(
  detectATSFromPage({
    url: custom,
    html: '<iframe src="https://apply.workable.com/acme/j/123"></iframe>'
  }),
  'workable'
);

console.log('Page-based ATS detection passed: embedded Greenhouse/Lever/Ashby/Workable, URL precedence, ambiguity and prose rejection.');
