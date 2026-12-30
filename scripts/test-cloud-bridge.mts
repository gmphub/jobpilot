import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { runCloudForm } from '../cloud/bridge.mts';

const text = await readFile(new URL('../edge-autofill/runner-bridge/bridge.js',import.meta.url),'utf8');
const inspect = text.slice(text.indexOf('async function inspect(cmd) {')).trim();
const applicant = {email:'test@example.test',cvSha256:''};
const pdf = Buffer.from('%PDF-1.4 fixture only');
applicant.cvSha256 = createHash('sha256').update(pdf).digest('hex');
const cv = {name:'fixture.pdf',base64:pdf.toString('base64'),sha256:applicant.cvSha256};
const company = 'Test Academy', title = 'Course Designer';
const id = '48cd80dc-7855-4262-824e-2d8e07433df7';
const ashby = 'https://jobs.ashbyhq.com/test-academy/' + id + '/application';
const lever = 'https://jobs.eu.lever.co/testacademy/' + id + '/apply';
const greenhouse = 'https://job-boards.greenhouse.io/testacademy/jobs/1234';
const email = '<label>E-mail<input type=email name=email required></label>';
const submit = '<button>Submit application</button>';
const form = '<form method=post>' + email + submit + '</form>';
// Every request is fulfilled or aborted locally; DNS is disabled as a second barrier.
const browser = await chromium.launch({headless:true,args:['--host-resolver-rules=MAP * ~NOTFOUND']});
let sent = 0, reserved = 0, started = 0;
const posted: Buffer[] = [];
const run = async (html: string, url = ashby, receipt = '<h1>Thank you for applying!</h1>', source = inspect,
                   allowReservation = true) => {
  const context = await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
  const page = await context.newPage();
  const unexpected: string[] = [];
  await context.route('**/*',async route => {
    const req = route.request();
    if (req.url() !== url || ![ashby,lever,greenhouse].includes(url)) {
      unexpected.push(req.url());
      return route.abort();
    }
    if (req.method() === 'POST') {
      sent++;
      posted.push(req.postDataBuffer()!);
      return route.fulfill({contentType:'text/html',body:receipt});
    }
    started++;
    if (html === 'redirect') return route.fulfill({status:302,headers:{location:'https://localhost:23991/redirect'}});
    return route.fulfill({contentType:'text/html',body:'<h1>'+title+'</h1><p>'+company+'</p>'+html});
  });
  try {
    const result = await runCloudForm(page,{
      url,company,title,applicant, guard:async()=>{}, reserve:async()=>{
        if (!allowReservation) throw Error('Reservation denied');
        reserved++;
      },
      resolve:async field => field.label === 'E-mail' ? applicant.email : field.label === 'CV' ? cv : undefined
    },source);
    assert.ok(page.isClosed());
    assert.deepEqual(unexpected,[]);
    return result;
  } finally { await context.close(); }
};
try {
  const result = await run(`
    <script>
      // Detect any accidental main-world execution of the extension.
      globalThis.jobpilotRead={token:'page-token'};
      globalThis.runnerCommand=() => { throw Error('untrusted'); };
      Document.prototype.querySelectorAll=()=>{throw Error('wrong world')};
    </script>
    <form method=post enctype="multipart/form-data" onsubmit="if(window.jobpilotRead.token!=='page-token')return false">
      ${email}<label>CV<input type=file name=cv required></label>${submit}
    </form>`);
  assert.equal(result.state,'confirmed',JSON.stringify(result));
  assert.equal(sent,1);
  assert.equal(reserved,1);
  assert.ok(posted[0].includes(pdf) && posted[0].includes(applicant.email));
  assert.equal((await run('<form method=post>'+email+submit+submit+'</form>',lever)).state,'blocked');
  assert.equal((await run('<form method=post>'+email+'<label>I agree to the terms<input type=checkbox required></label>'+submit+'</form>',greenhouse)).state,'blocked');
  assert.equal((await run('<form method=post>'+email+'<label>Unknown answer<input name=unknown required></label>'+submit+'</form>')).state,'review');
  assert.equal((await run('<form method=post action="https://127.0.0.1/post">'+email+submit+'</form>')).state,'blocked');
  assert.equal((await run('<form method=post>'+email+'<button>Continue</button></form>')).state,'blocked');
  assert.equal((await run('<p>Verify you are human</p>'+form)).state,'blocked');
  assert.equal((await run('<iframe title="captcha" height="250"></iframe>'+form)).state,'blocked');
  assert.equal((await run(form,ashby,undefined,inspect,false)).state,'blocked');
  assert.equal((await run('redirect')).state,'blocked');
  assert.equal((await run(form+'<script>location.replace("https://elsewhere.test/")</script>')).state,'blocked');
  assert.equal((await run(form+'<script>history.replaceState(null,"","/test-academy/other")</script>')).state,'blocked');
  assert.equal((await run(form+'<script>history.replaceState(null,"","?job_id=OTHER")</script>')).state,'blocked');
  const before = started;
  for (const bad of [ashby+'?redirect=https://localhost/',ashby+'#x',ashby.replace('jobs.', 'user:pass@jobs.'),
    ashby.replace('https','http'),ashby.replace('test-academy','test-academy-2'),ashby.replace('ashbyhq.com','ashbyhq.com.fake.test'),
    'https://localhost:23991/', 'https://127.0.0.1/jobs/123', 'https://www.linkedin.com/jobs/view/123456789']) {
    assert.equal((await run(form,bad)).state,'blocked',bad);
  }
  assert.equal((await run(form,ashby,'','invalid inspect source')).state,'blocked');
  assert.equal(started,before);
  assert.equal(sent,1);
  assert.equal(reserved,1);
  assert.equal((await run(form,lever,'<h1>Still processing</h1>')).state,'uncertain');
  assert.equal(sent,2);
  assert.equal(reserved,2);
  assert.equal((await run(form,greenhouse,'<script>location.href="https://elsewhere.test/"</script><h1>Thank you for applying!</h1>')).state,'uncertain');
  assert.equal(sent,3);
  assert.equal(reserved,3);
  console.log('Isolated cloud form bridge passed intercepted Chromium checks. One reservation per click, no retries.');
} finally { await browser.close(); }
