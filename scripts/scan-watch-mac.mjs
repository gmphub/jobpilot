import { execFile } from 'node:child_process';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { watchScan } from './scan-watch.mjs';

const file = homedir() + '/Library/Application Support/JobPilot/ScanWatch/status.json';
const execute = promisify(execFile);
const gh = async (path, body) => {
  // gh uses the existing Keychain login. No credentials in the plist, script,
  // arguments, status or logs. All API paths and inputs are code constants.
  const args = ['api', '--hostname', 'github.com', '--method', body ? 'POST' : 'GET',
    '-H', 'Accept: application/vnd.github.raw+json', path];
  if (body) {
    args.push('-f', 'ref=' + body.ref);
    for (const [key, value] of Object.entries(body.inputs)) args.push('-F', 'inputs[' + key + ']=' + value);
  }
  const { stdout } = await execute('gh', args, { timeout: 12_000, killSignal: 'SIGKILL',
    env: { HOME: homedir(), PATH: process.env.PATH, GH_PROMPT_DISABLED: '1' } });
  if (!body) return JSON.parse(stdout);
};

async function run(mode) {
  if (!['--check', '--tick'].includes(mode) || process.argv.length !== 3) throw Error();
  const dry = mode === '--check';
  let previous;
  if (!dry) {
    try { previous = JSON.parse(await readFile(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const save = async state => {
    const tmp = file + '.' + process.pid;
    await writeFile(tmp, JSON.stringify(state) + '\n', { mode: 0o600 });
    await rename(tmp, file);
  };
  const state = await watchScan({ previous, request: gh, save, dry, mac: true });
  if (dry) console.log(JSON.stringify(state));
  if (state.result.endsWith('-unavailable')) process.exitCode = 1;
}

run(process.argv[2]).catch(() => { console.error('Scan watch unavailable. Check the installation and GitHub login.'); process.exitCode = 1; });
