/**
 * JobPilot application runner (desktop, Playwright).
 *
 * Opens an ATS application page in your own browser profile, injects the same
 * autofill program the bookmarklet uses, attaches the chosen CV, prints the
 * filled/missing report and then STOPS. You review and submit yourself.
 *
 * Usage:
 *   pnpm apply --url "https://job-boards.greenhouse.io/..." --backup ~/jobpilot-backup.json
 *   pnpm apply --job scheduled:jobicy:168154 --backup ~/jobpilot-backup.json --cv master
 *   pnpm apply --url "..." --backup ~/backup.json --cv /path/to/cv.pdf --dry-run
 */
import { chromium } from 'playwright';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { atsFromUrl, buildFillScript } from '../src/lib/atsAutofill';
import { cvFromAsset, fieldsFromProfile, pickCv, toBase64, type RunnerFields } from './input.mts';
import type { CVAsset, Job, Profile } from '../src/types';

interface Args {
  url?: string;
  job?: string;
  backup?: string;
  profileFile?: string;
  cv?: string;
  profileDir: string;
  channel: string;
  headless: boolean;
  dryRun: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    profileDir: `${homedir()}/.cache/jobpilot-playwright`,
    channel: 'chrome',
    headless: false,
    dryRun: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error(`${flag} needs a value`);
      i += 1;
      return next;
    };
    if (flag === '--url') args.url = value();
    else if (flag === '--job') args.job = value();
    else if (flag === '--backup') args.backup = value();
    else if (flag === '--profile') args.profileFile = value();
    else if (flag === '--cv') args.cv = value();
    else if (flag === '--profile-dir') args.profileDir = value();
    else if (flag === '--channel') args.channel = value();
    else if (flag === '--headless') args.headless = true;
    else if (flag === '--dry-run') args.dryRun = true;
    else if (flag === '--help' || flag === '-h') {
      console.log('Options: --url <ats url> | --job <job id> --backup <json> [--cv <id|label|file|master>] [--profile <json>] [--profile-dir <dir>] [--channel chrome|msedge|chromium] [--headless] [--dry-run]');
      process.exit(0);
    } else throw new Error(`Unknown option ${flag}`);
  }
  return args;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

interface BackupShape {
  profile?: Partial<Profile>;
  cvs?: CVAsset[];
  jobs?: Job[];
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const backup: BackupShape = args.backup ? readJson<BackupShape>(args.backup) : {};
  const profile: Partial<Profile> = {
    ...(backup.profile ?? {}),
    ...(args.profileFile ? readJson<Partial<Profile>>(args.profileFile) : {})
  };
  const cvs = Array.isArray(backup.cvs) ? backup.cvs : [];
  const jobs = Array.isArray(backup.jobs) ? backup.jobs : [];

  const url = args.url ?? (args.job ? jobs.find((job) => job.id === args.job)?.url : undefined);
  if (!url) {
    console.error('Missing --url (or --job plus a backup that contains that job).');
    process.exit(1);
  }

  const fields = fieldsFromProfile(profile);
  const filled = Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Partial<RunnerFields>;

  let cv: { fileName: string; base64: string; mime?: string } | undefined;
  if (args.cv && existsSync(args.cv)) {
    cv = { fileName: basename(args.cv), base64: toBase64(readFileSync(args.cv)), mime: 'application/pdf' };
  } else {
    const asset = pickCv(cvs, args.cv);
    cv = asset ? cvFromAsset(asset) : undefined;
    if (asset && !cv) console.warn(`CV "${asset.label}" has no local bytes (cloud-only). Pass --cv <path-to-pdf>.`);
  }

  const ats = atsFromUrl(url);
  console.log(JSON.stringify({ url, ats, fields: filled, cv: cv ? { fileName: cv.fileName, kb: Math.round((cv.base64.length * 3) / 4 / 1024) } : null }, null, 2));
  if (args.dryRun) return;

  const context = await chromium.launchPersistentContext(args.profileDir, {
    channel: args.channel === 'chromium' ? undefined : args.channel,
    headless: args.headless,
    viewport: null
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForSelector('input,textarea', { timeout: 30_000 }).catch(() => undefined);
    await page.evaluate(buildFillScript({ ats, fields, cv }));
    const report = (await page.evaluate(() => (window as unknown as { __jobpilotAutofillReport?: unknown }).__jobpilotAutofillReport)) as
      | { filled?: string[]; missing?: string[]; cv?: string }
      | undefined;
    console.log('Autofill report:', JSON.stringify(report ?? null));
    if (report?.missing?.length) console.log('Missing fields:', report.missing.join(', '));
    // Multi-step forms: fill the current step, click Next yourself, then press
    // Enter here to re-run the fill on the next step.
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    for (;;) {
      const answer = await rl.question('Enter = refill current step · s = stop and close the browser: ');
      if (answer.trim().toLowerCase() === 's') break;
      await page.evaluate(buildFillScript({ ats, fields, cv }));
      const next = (await page.evaluate(() => (window as unknown as { __jobpilotAutofillReport?: unknown }).__jobpilotAutofillReport)) as
        | { filled?: string[]; missing?: string[] }
        | undefined;
      console.log('Autofill report:', JSON.stringify(next ?? null));
    }
    rl.close();
  } finally {
    await context.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
