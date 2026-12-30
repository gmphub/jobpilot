/**
 * LinkedIn alert importer tests. Fixtures are SYNTHETIC (modelled on the documented
 * alert layout, not captured emails). When a real alert email is available, add it
 * here as an additional fixture — the parsers are heuristic.
 */
import assert from 'node:assert/strict';
// @ts-expect-error — plain ESM scripts without type declarations.
import * as li from '../public/automation/linkedin-alerts.mjs';
// @ts-expect-error — plain ESM script without type declarations.
import { scoreJob, linkedinMatches } from '../public/automation/scan.mjs';

// --- canonical URLs -------------------------------------------------------
assert.deepEqual(li.canonicalJobUrl('https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=abc%3D%3D&refId=x&midToken=y'), {
  id: '3912345678',
  url: 'https://www.linkedin.com/jobs/view/3912345678'
});
assert.equal(li.canonicalJobUrl('https://it.linkedin.com/jobs/view/instructional-designer-at-acme-3912345678?position=1')?.id, '3912345678');
assert.equal(li.canonicalJobUrl('https://www.linkedin.com/jobs/view/3912345678')?.url, 'https://www.linkedin.com/jobs/view/3912345678');
assert.equal(li.canonicalJobUrl('https://www.linkedin.com/jobs/search/?keywords=x'), null);
assert.equal(li.canonicalJobUrl('https://evil.example/linkedin.com/jobs/view/3912345678'), null, 'host must be linkedin.com');
assert.equal(li.canonicalJobUrl('https://www.linkedin.com/jobs/view/12'), null, 'ids are at least 6 digits');

// --- sender gate ----------------------------------------------------------
assert.equal(li.isLinkedInSender('LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>'), true);
assert.equal(li.isLinkedInSender('jobs@mail.linkedin.com'), true);
assert.equal(li.isLinkedInSender('LinkedIn <noreply@linkedin.com.evil.test>'), false);
assert.equal(li.isLinkedInSender('Someone <someone@gmail.com>'), false);

// --- plain-text parsing ---------------------------------------------------
const textBody = `
Your job alert for Instructional Designer in Italy
New jobs match your preferences.

Instructional Designer
Acme Learning
Milan, Lombardy, Italy
View job: https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=aaa&refId=bbb

Learning Experience Designer
Globex · Remote
2 days ago
View job: https://www.linkedin.com/comm/jobs/view/3912345999/?trackingId=ccc

See all jobs on LinkedIn: https://www.linkedin.com/comm/jobs/search?keywords=x
Unsubscribe: https://www.linkedin.com/e/v2?x=1
`;
const fromText = li.parseAlertText(textBody);
assert.equal(fromText.length, 2);
assert.deepEqual(
  fromText.map(({ id, title, company, location }: any) => ({ id, title, company, location })),
  [
    { id: '3912345678', title: 'Instructional Designer', company: 'Acme Learning', location: 'Milan, Lombardy, Italy' },
    { id: '3912345999', title: 'Learning Experience Designer', company: 'Globex', location: 'Remote' }
  ]
);

// --- HTML parsing (table layout, tracking params, &amp;, image link + title link + button) ---
const htmlBody = `
<html><body><table>
<tr><td style="display:none">&#8203;&#847; preheader &zwnj;</td></tr>
<tr><td><a href="https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=aaa&amp;refId=bbb"><img src="x.png"></a></td>
<td>
  <a href="https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=aaa&amp;refId=bbb" style="font-weight:bold">Instructional Designer</a>
  <p>Acme Learning &middot; Milan, Lombardy, Italy</p>
  <p>Actively recruiting</p>
  <a href="https://www.linkedin.com/comm/jobs/view/3912345678/?trackingId=zzz">View job</a>
</td></tr>
<tr><td>
  <a href="https://www.linkedin.com/comm/jobs/view/3912345999/?trackingId=ccc">Learning Experience Designer</a>
  <div>Globex</div>
  <div>Remote</div>
  <div>2 days ago</div>
  <a href="https://www.linkedin.com/comm/jobs/view/3912345999/?trackingId=ddd">View job</a>
</td></tr>
<tr><td><a href="https://www.linkedin.com/comm/jobs/search?keywords=x">See all jobs</a></td></tr>
</table></body></html>`;
const fromHtml = li.parseAlertHtml(htmlBody);
assert.equal(fromHtml.length, 2);
assert.deepEqual(
  fromHtml.map(({ id, title, company, location }: any) => ({ id, title, company, location })),
  [
    { id: '3912345678', title: 'Instructional Designer', company: 'Acme Learning', location: 'Milan, Lombardy, Italy' },
    { id: '3912345999', title: 'Learning Experience Designer', company: 'Globex', location: 'Remote' }
  ]
);

// --- merge: one entry per id, canonical urls, receivedAt carried through ----
const merged = li.parseAlertMessage({ text: textBody, html: htmlBody, receivedAt: '2026-12-14T08:00:00.000Z' });
assert.equal(merged.length, 2);
assert.ok(merged.every((entry: any) => /^https:\/\/www\.linkedin\.com\/jobs\/view\/\d+$/.test(entry.url)));
assert.ok(merged.every((entry: any) => entry.postedAt === '2026-12-14T08:00:00.000Z'));
// A message with no usable body yields nothing, not an exception.
assert.deepEqual(li.parseAlertMessage({}), []);
// HTML-only / text-only both work.
assert.equal(li.parseAlertMessage({ html: htmlBody }).length, 2);
assert.equal(li.parseAlertMessage({ text: textBody }).length, 2);

// Easy Apply is a per-listing hint. An ordinary LinkedIn URL, a neighbouring
// card or an advert for the feature does not establish how a job accepts CVs.
const easyTag = 'LinkedIn Easy Apply';
const hasEasy = (entry: any) => li.toFeedJob(entry).tags.includes(easyTag);
const firstUrl = fromText[0].url;
const secondUrl = fromText[1].url;
const plain = (url: string, company = 'Acme') =>
  ['Senior Instructional Designer', company, 'Italy (Remote)', 'Easy Apply', 'View job: '+url].join('\n');
for (const wrapper of ['https://tracker.example/?url=', 'https://tracker.example/path/', '//tracker.example/#']) {
  assert.equal(li.canonicalJobUrl(wrapper+firstUrl), null);
  assert.deepEqual(li.parseAlertMessage({text:plain(wrapper+firstUrl)}), []);
}
assert.equal(li.canonicalJobUrl('View job: '+firstUrl+'?trk=abc')?.url, firstUrl);
for (const suffix of ['/redirect/987654321', '5'.repeat(20)]) {
  assert.equal(li.canonicalJobUrl(firstUrl+suffix), null);
}
// A malformed alert can shift a recipient, contact link or footer into any
// of the three public fields. Drop just that card before merging variants.
for (const leak of [
  'recipient@example.org', 'recipient&#64;example.org', 'recipient%40example.org',
  'https://example.org/unsubscribe/999', 'example.org/manage?id=123', '+39 300 123 4567',
  'This email was intended for A. B.', 'Questa email è destinata a A. B.',
  'Este e-mail foi enviado para A. B.', 'Manage your notifications', 'token=private',
  'CV-private.pdf', 'hidden\u202econtent'
]) {
  for (const key of ['title','company','location']) {
    const unsafe = {...fromText[0], location:'Italy (Remote)', [key]:leak};
    assert.equal(li.toFeedJob(unsafe), null, key + ' must not reach public job metadata');
  }
  const text = plain(firstUrl,leak)+'\n\n'+plain(secondUrl, 'L’Atelier.ai & C. S.p.A.');
  const jobs = li.parseAlertMessage({text}).map(li.toFeedJob);
  assert.deepEqual(jobs.map((job: any) => job.company), ['L’Atelier.ai & C. S.p.A.'],leak);
  assert.deepEqual(linkedinMatches(jobs, 40).map((job: any) => job.url),[secondUrl]);
}
const card = (url: string, label: string) =>
  `<div><a href="${url}">Product Designer</a><p>Acme · Italy (Remote)</p>${label}</div>`;
const unsafeHtml = card(firstUrl, '<p>Easy Apply</p>').replace('Acme', 'recipient&#64;example.org');
assert.deepEqual(li.parseAlertHtml(unsafeHtml), []);
const safeVariant = li.parseAlertMessage({text:plain(firstUrl, 'recipient@example.org'), html:card(firstUrl, '')});
assert.equal(safeVariant[0].company, 'Acme');
assert.equal(hasEasy(safeVariant[0]), false, 'a rejected card cannot supply a badge');
for (const label of ['Easy Apply', 'Candidatura semplice', 'Candidatura facilitata', 'Candidatura simplificada']) {
  const alert = li.parseAlertMessage({
    text: textBody.replace('2 days ago', label),
    html: card(firstUrl, '<p>Apply</p>') + card(secondUrl, '')
  });
  assert.deepEqual(alert.map(hasEasy), [false, true], label);
  assert.equal(alert[1].title, 'Learning Experience Designer');
  assert.equal(alert[1].company, 'Globex');
  assert.deepEqual(li.parseAlertHtml(card(firstUrl, `<p>${label}</p>`) + card(secondUrl, '')).map(hasEasy), [true, false]);
}
const markedHtml = card(firstUrl, '') + card(secondUrl, `<a href="${secondUrl}?trk=xyz">Easy&nbsp;Apply</a>`);
const fromBoth = li.parseAlertMessage({ text: textBody, html: markedHtml });
assert.deepEqual(fromBoth.map(hasEasy), [false, true], 'preserve HTML badge when plain text wins metadata');
assert.equal(fromBoth[1].company, 'Globex');
assert.deepEqual(li.dedupeEntries([...merged, ...fromBoth]).map(hasEasy), [false, true]);
assert.deepEqual(li.dedupeEntries([...fromBoth, ...merged]).map(hasEasy), [false, true]);
assert.deepEqual(li.parseAlertText(textBody.replace('View job:', 'Easy Apply:')).map(hasEasy), [true, false]);
assert.deepEqual(li.parseAlertText('Easy Apply\n' + textBody).map(hasEasy), [false, false]);
assert.deepEqual(li.parseAlertText(`Easy Apply\n\nView job: ${firstUrl}`).map(hasEasy), [false]);
assert.deepEqual(li.parseAlertHtml(card(firstUrl, '') + '<div>Easy Apply</div>' + card(secondUrl, '')).map(hasEasy), [false, false]);
const imageLink = `<a href="${secondUrl}"><img alt="Easy Apply" src="badge.png"></a>`;
assert.deepEqual(li.parseAlertHtml(card(firstUrl, imageLink) + card(secondUrl, '')).map(hasEasy), [false, true], 'bind linked badge by ID');
assert.deepEqual(li.parseAlertHtml(card(firstUrl, '<p>Easy Apply</p><a href="https://example.org/">Apply on company site</a>')).map(hasEasy), [false]);
assert.deepEqual(li.parseAlertHtml(card(firstUrl, `<!-- <a href="${firstUrl}">Easy Apply</a> -->`)).map(hasEasy), [false]);
for (const href of [`data-href="${firstUrl}" href="https://example.org/"`, `href="https://example.org/?url=${firstUrl}"`]) {
  assert.deepEqual(li.parseAlertHtml(card(firstUrl, `<a ${href}>Easy Apply</a>`)).map(hasEasy), [false]);
}
const markedJobs = li.parseAlertMessage({html: markedHtml}).map(li.toFeedJob);
const matched = linkedinMatches(markedJobs, 0);
assert.equal(matched.length, 2);
assert.deepEqual(matched.filter((j: any) => j.tags.includes(easyTag)).map((j: any) => j.url), [secondUrl]);
for (const other of ['Apply now', 'Apply on company site', 'Try Easy Apply today', '<a href="https://example.org/">Easy Apply</a>']) {
  assert.deepEqual(li.parseAlertHtml(card(firstUrl, other)).map(hasEasy), [false], other);
}
const conflict = li.parseAlertMessage({text: textBody.replace('2 days ago', 'Apply on company website'), html: markedHtml});
assert.deepEqual(li.dedupeEntries([...fromBoth, ...conflict]).map(hasEasy), [false, false], 'external evidence wins');

// --- cross-email dedupe keeps the most complete record ----------------------
const deduped = li.dedupeEntries([
  { id: '1000001', url: 'u1', title: '', company: '', location: '' },
  { id: '1000001', url: 'u1', title: 'Learning Designer', company: 'Initech', location: 'Rome' },
  { id: '1000002', url: 'u2', title: 'Curriculum Designer', company: 'Hooli', location: '' },
  { id: '1000002', url: 'u2', title: 'Other', company: 'Other', location: '' }
]);
assert.equal(deduped.length, 2);
assert.equal(deduped.find((entry: any) => entry.id === '1000001').company, 'Initech');
assert.equal(deduped.find((entry: any) => entry.id === '1000002').company, 'Hooli', 'first complete record wins');

// --- feed conversion + scorer compatibility ---------------------------------
const job = li.toFeedJob(merged[0]);
assert.equal(job.id, 'linkedin:3912345678');
assert.equal(job.source, 'LinkedIn alert');
assert.ok(job.description.length > 20, 'the app drops feed items without a description');
const scored = scoreJob({ ...job, remoteScope: 'unknown', remoteEvidence: '' });
assert.equal(typeof scored.score, 'number');
const sparse = li.toFeedJob({ id: '1000003', url: 'https://www.linkedin.com/jobs/view/1000003', title: '', company: '', location: '' });
assert.ok(sparse.title && sparse.company && sparse.description, 'sparse entries still produce a valid feed item');

// --- config -----------------------------------------------------------------
assert.equal(li.linkedInConfigFromEnv({}), null);
assert.equal(li.linkedInConfigFromEnv({ GMAIL_CLIENT_ID: 'a', GMAIL_CLIENT_SECRET: 'b' }), null);
const gmailEnv = { GMAIL_CLIENT_ID: 'a', GMAIL_CLIENT_SECRET: 'b', GMAIL_REFRESH_TOKEN: 'c' };
const config = li.linkedInConfigFromEnv({ ...gmailEnv, GMAIL_ALERT_DAYS: '99' });
assert.equal(li.linkedInConfigFromEnv({ ...gmailEnv, GMAIL_ALERT_QUERY: 'label:custom' }).query, 'label:custom');
assert.match(config.query, /newer_than:30d/, 'lookback is capped at 30 days');
assert.match(config.query, /subject:\"job alert\"/, 'default query targets job-alert messages rather than all LinkedIn social digests');

// --- Gmail flow against a mocked API ----------------------------------------
const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const messages: Record<string, any> = {
  m1: {
    internalDate: String(Date.parse('2026-12-14T08:00:00Z')),
    payload: {
      mimeType: 'multipart/alternative',
      headers: [
        { name: 'From', value: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>' },
        { name: 'Subject', value: 'Remote Instructor at Example Inc' }
      ],
      parts: [
        { mimeType: 'text/plain', body: { data: b64(textBody) } },
        { mimeType: 'multipart/related', parts: [{ mimeType: 'text/html', body: { data: b64(markedHtml) } }] }
      ]
    }
  },
  m2: {
    // Same jobs again in a later digest -> must dedupe.
    internalDate: String(Date.parse('2026-12-14T20:00:00Z')),
    payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'jobalerts-noreply@linkedin.com' }], body: { data: b64(textBody) } }
  },
  m3: {
    // Spoofed-looking sender with a LinkedIn-style link -> must be ignored.
    internalDate: String(Date.now()),
    payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Promo <deals@example.org>' }], body: { data: b64('Fake Role\nFake Co\nNowhere\nView job: https://www.linkedin.com/jobs/view/9999999999/') } }
  }
};
const calls: string[] = [];
const fakeFetch = async (url: any, init: any = {}) => {
  const href = String(url);
  calls.push(href);
  const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
  if (href === 'https://oauth2.googleapis.com/token') {
    assert.match(String(init.body), /grant_type=refresh_token/);
    return json({ access_token: 'tok' });
  }
  assert.equal(init.headers.Authorization, 'Bearer tok');
  if (href.includes('/messages?')) {
    const query = new URL(href).searchParams.get('q');
    // Gmail's braces form an OR group. A title-only email must qualify by its sender alone,
    // with the domain and time window still required for every alternative.
    assert.equal(query, 'from:(linkedin.com) {from:jobalerts-noreply@linkedin.com subject:"job alert" subject:"job recommendations" subject:"vagas" subject:"oportunidades de emprego"} newer_than:3d');
    return json({ messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] });
  }
  const id = href.split('/messages/')[1].split('?')[0];
  return json(messages[id]);
};
const result = await li.fetchLinkedInAlertJobs(li.linkedInConfigFromEnv(gmailEnv), fakeFetch);
assert.equal(result.stats.messages, 3);
assert.equal(result.stats.skippedSender, 1);
assert.equal(result.jobs.length, 2, 'duplicates across emails and the foreign sender are dropped');
assert.deepEqual(result.jobs.map((item: any) => item.tags), [['LinkedIn job alert'], ['LinkedIn job alert', easyTag]]);
assert.ok(!result.jobs.some((item: any) => item.url.includes('9999999999')));
assert.ok(calls.every((href) => href.startsWith('https://oauth2.googleapis.com/') || href.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/')));
assert.ok(calls.every((href) => !/\bmodify|\bsend|\bdelete/i.test(href)), 'importer only reads');

// --- token failures give an actionable message without leaking secrets --------
const failingFetch = async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) });
await assert.rejects(
  () => li.getAccessToken({ clientId: 'id-123', clientSecret: 'secret-456', refreshToken: 'refresh-789' }, failingFetch),
  (error: Error) => /invalid_grant/.test(error.message) && /Testing/.test(error.message) && !/secret-456|refresh-789/.test(error.message)
);

console.log('LinkedIn alert importer tests passed');

// Client configuration and account grants have different recovery procedures.
// Provider-controlled errors must not be copied into a published source report.
for (const [providerError, expected] of [
  ['invalid_client', /invalid_client.*client ID.*client secret/i],
  ['arbitrary-provider-text-refresh-789', /HTTP 401/]
] as const) {
  await assert.rejects(() => li.getAccessToken(
    { clientId:'id-123', clientSecret:'secret-456', refreshToken:'refresh-789' },
    async () => ({ ok:false, status:401, json:async () => ({ error:providerError, error_description:'secret-456' }) })
  ), (error: Error) => expected.test(error.message) && !/secret-456|refresh-789|id-123/.test(error.message));
}
