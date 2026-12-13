import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = await mkdtemp(join(tmpdir(), 'jobpilot-runner-test-'));
const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  if (_req.url === '/steps') {
    res.end(`<h1>Step 1 Profile</h1><input type="email"><button>Next</button>
      <script>
      document.querySelector('button').onpointerdown = e => {
        if (e.isTrusted) document.querySelector('button').onclick = () => {
          document.body.innerHTML = '<h1>Step 2 Voice Interview</h1><input type="email"><button>Continue</button>';
        };
      };
      </script>`);
    return;
  }
  res.end('<h1>Sign in</h1><input type="email"><input type="password"><button>Sign in</button>');
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const addr = server.address();
if (!addr || typeof addr === 'string') throw new Error('Test server did not start');
const url = `http://127.0.0.1:${addr.port}/`;
const backup = join(dir, 'backup.json');
await writeFile(backup, JSON.stringify({ profile: { name: 'Test Applicant', email: 'test@example.invalid' }, jobs: [{ id: 'test', url }] }));
function run(args: string[]) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'runner/apply.mts', ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (data) => { output += data; if (output.includes('Enter = refill') && !child.stdin.writableEnded) child.stdin.end('s\n'); });
    child.stderr.on('data', (data) => { output += data; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 45000);
    child.on('error', reject);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, output }); });
  });
}
try {
  const noId = await run(['--url', url, '--backup', backup, '--outcome-backup', join(dir, 'out.json'), '--dry-run']);
  assert.notEqual(noId.code, 0);
  assert.match(noId.output, /requires --job or --draft/);
  const login = await run(['--url', url, '--backup', backup, '--profile-dir', join(dir, 'profile'), '--channel', 'chromium', '--headless', '--supervise']);
  assert.equal(login.code, 0, login.output);
  assert.match(login.output, /Login wall detected/);
  assert.doesNotMatch(login.output, /Autofill report/);
  const steps = await run(['--url', url + 'steps', '--backup', backup, '--profile-dir', join(dir, 'profile'), '--channel', 'chromium', '--headless', '--auto-next']);
  assert.equal(steps.code, 0, steps.output);
  assert.match(steps.output, /Interview detected/, steps.output);
  assert.equal(steps.output.match(/Autofill report/g)?.length, 1, steps.output);
  console.log('Runner CLI login and outcome guard checks passed.');
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
}
