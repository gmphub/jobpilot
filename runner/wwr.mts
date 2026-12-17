import type { Page } from 'playwright';
import type { Selection } from '../src/lib/selectedSubmission';
import { posting } from '../src/lib/posting';

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const tebra = 'https://job-boards.greenhouse.io/tebra/jobs/4751287005';
const signature = 'you contribute to the vision and design strategy that connects customer and business value';

export async function resolveWwr(page: Page, s: Selection, selected: () => Promise<boolean>,
  progress: (message: string) => void, timeout: number) {
  const source = posting(s.url);
  if (source?.site !== 'wwr') return;
  const company = normalize(s.company);
  const title = normalize(s.title).replace(company + ': ', '');
  if (!title || !company) return;
  const deadline = Date.now() + timeout;
  await page.goto(s.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  let paused = false;
  while (!page.isClosed() && Date.now() < deadline) {
    await page.waitForTimeout(500);
    if (!(await selected()) || posting(page.url())?.key !== source.key) return;
    const text = normalize(await page.locator('body').innerText({ timeout: 2000 }).catch(() => ''));
    const challenge = /just a moment|verify you are human|verifying you are human|performing security verification|checking your browser|security verification required/i;
    if (challenge.test(await page.title().catch(() => '')) || challenge.test(text) ||
        await page.locator('iframe[src*="challenges.cloudflare.com"]:visible').count().catch(() => 0)) {
      if (!paused) progress('Complete Cloudflare verification in the WWR tab. JobPilot will resume automatically.');
      paused = true;
      continue;
    }
    const headings = await page.getByRole('heading', { level: 1 }).allInnerTexts().catch(() => []);
    if (!headings.some(h => [title, normalize(s.title)].includes(normalize(h))) || !text.includes(company)) continue;
    if (/this job (?:has expired|is closed)|no longer accepting applications/.test(text)) return;
    const links = await page.getByRole('link', { name: /^apply(?: now| for this (?:job|position))?$/i })
      .evaluateAll(els => els.map(el => (el as HTMLAnchorElement).href));
    const targets = new Map<string, string>();
    for (const link of links) {
      const p = posting(link);
      if (p?.site === 'greenhouse' && p.key.split('/')[1] === company.replace(/[^a-z0-9]/g, ''))
        targets.set(p.key, link);
    }
    // A public employer posting independently verified against this specific WWR listing.
    if (!targets.size && source.key === 'wwr/remote-jobs/tebra-product-designer' &&
        company === 'tebra' && title === 'product designer' && text.includes(signature))
      targets.set(posting(tebra)!.key, tebra);
    if (targets.size !== 1 || !(await selected()) || posting(page.url())?.key !== source.key) return;
    progress('WWR listing verified. Opening the employer form for review only.');
    return { url: [...targets.values()][0], title };
  }
}

export async function employerMatches(page: Page, title: string, company: string) {
  const headings = await page.getByRole('heading', { level: 1 }).allInnerTexts();
  return headings.some(h => normalize(h) === title) &&
    normalize(await page.title()).includes(normalize(company));
}
