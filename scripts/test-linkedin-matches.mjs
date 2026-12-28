import assert from 'node:assert/strict';
import { toFeedJob } from '../public/automation/linkedin-alerts.mjs';
import { scoreJob } from '../public/automation/scan.mjs';
import { linkedinMatches } from './linkedin-matches.mjs';

const alert = (location = 'Remote', extra = {}) => toFeedJob({
  id: '4474306699', url: 'https://www.linkedin.com/jobs/view/4474306699',
  title: 'Instructional Designer', company: 'Classroom', location, ...extra
});
const match = job => linkedinMatches([job])[0];
const base = match(alert());
assert.equal(base.remoteScope, 'unknown');
assert.equal(base.score, scoreJob(base).score);
assert.equal(linkedinMatches([base], base.score).length, 1);
assert.equal(linkedinMatches([base], base.score + 1).length, 0);
assert.deepEqual(match({ ...base, id: 'scheduled:' + base.id }), base);
for (const location of ['Remote, Italy', 'Europe (Remote)', 'EMEA (Remote)', 'Remote, Worldwide']) {
  assert.ok(match(alert(location)), location);
}
const irc = alert('New York, NY (Remote)', {
  company: 'International Rescue Committee', title: 'Program Officer, Instructional Design'
});
assert.equal(match({ ...irc, remoteScope: 'worldwide', remoteEvidence: 'International' }).remoteScope, 'unknown');
assert.equal(match(alert('Nashua, NH (Remote)')).remoteScope, 'unknown');
assert.equal(match(alert('', { title: 'Instructional Designer (Remote)' })).remoteScope, 'unknown');
for (const location of ['Italy', 'USA (Remote)', 'U.S. only (Remote)', 'Remote, Canada', 'Remote, UK',
  'Remote - France only', 'Remote - Germany-only', 'Remote - Europe except Italy', 'Milan (Hybrid)',
  'Remote (on-site)', '', 'London']) {
  assert.equal(match(alert(location)), undefined, location);
}
for (const patch of [
  { title: 'Software Engineer' }, { title: 'Instructional Designer Intern' },
  { title: 'Instructional Designer (US only)' }, { source: 'Jobicy' },
  { active: false }, { remoteScope: 'country' }, { remoteScope: 'onsite' },
  { url: 'https://example.invalid/?url=' + base.url }, { url: 'https://linkedin.com/jobs/search/' },
  { description: 'Remote role. Must be authorized to work in Canada.' }
]) assert.equal(match({ ...alert(), ...patch }), undefined, JSON.stringify(patch));

const alias = { ...base, title: 'Senior Instructional Designer',
  url: 'https://it.linkedin.com/comm/jobs/view/senior-designer-4474306699/?trk=mail' };
assert.equal(match(alias).url, base.url);
const other = { ...base, url: 'https://www.linkedin.com/jobs/view/4474306700' };
const results = linkedinMatches([base, alias, other, null]);
assert.deepEqual(results.map(j => j.id).sort(), ['linkedin:4474306699', 'linkedin:4474306700']);
assert.ok(results.every(j => j.source === 'LinkedIn alert' && !j.url.includes('?')));
console.log('LinkedIn notification matches passed scope, scoring, title and canonical posting checks.');
