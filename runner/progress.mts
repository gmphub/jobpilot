import type { Page } from 'playwright';

// Keep form values, URLs and arbitrary page text out of progress messages.
const stage = String.raw`function(){
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const titles = [...document.querySelectorAll('h1,h2,h3,[role=heading],[aria-current=step],legend')]
    .filter(visible).map(el => el.innerText.trim()).join(' ');
  const step = /\bstep\s+(\d{1,3})\b/i;
  const active = [...document.querySelectorAll('[aria-current=step]')].find(visible)?.innerText || '';
  const numbers = (document.body?.innerText || '').match(/\bstep\s+\d{1,3}\b/gi) || [];
  const number = active.match(step)?.[1] || titles.match(step)?.[1] ||
    (numbers.length === 1 ? numbers[0].match(step)?.[1] : undefined);
  const interview = /\binterview\b/i.test(titles) ||
    [...document.querySelectorAll('button,iframe')].some(el => visible(el) &&
      /(?:start|begin|resume|voice|video|ai) interview/i.test(el.innerText || el.title || el.getAttribute('aria-label') || ''));
  const kind = interview ? 'interview' : /\breview\b/i.test(titles) ? 'review' :
    /\bprofile\b/i.test(titles) ? 'profile' : 'form';
  return (number ? 'Step ' + number + ' ' : '') + kind;
}`;

export async function atInterview(page: Page) {
  return page.evaluate<boolean>('(' + stage + ')().endsWith("interview")');
}

export async function observeProgress(page: Page, log: (message: string) => void = console.log) {
  let previous = '';
  await page.exposeBinding('__jobpilotProgress', ({ frame }, message: unknown) => {
    if (frame !== page.mainFrame() || typeof message !== 'string') return;
    if (/^Next clicked \((trusted|scripted)\)$/.test(message)) return log(message);
    if (!/^(Step \d{1,3} )?(profile|interview|review|form)$/.test(message) || message === previous) return;
    log(previous ? 'Stage changed: ' + previous + ' → ' + message : 'Stage: ' + message);
    previous = message;
    if (message.endsWith('interview')) log('Interview detected. Automation paused for you.');
  });
  const content = String.raw`(() => {
    if (window !== top || window.__jpWatching) return;
    window.__jpWatching = true;
    const read = ${stage};
    let last = '';
    function report() {
      if (!document.body || !document.body.innerText.trim()) return;
      const current = read();
      if (current !== last) window.__jobpilotProgress(current);
      last = current;
    }
    document.addEventListener('click', event => {
      const el = event.target.closest?.('button,input[type=button],input[type=submit],[role=button],a');
      if (!el) return;
      const label = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();
      if (/^(next\b|continue\b|save and continue\b)/i.test(label) && !/submit|send application/i.test(label)) {
        report();
        window.__jobpilotProgress(event.isTrusted ? 'Next clicked (trusted)' : 'Next clicked (scripted)');
      }
    }, true);
    report();
    setInterval(report, 500);
  })()`;
  await page.addInitScript({ content });
  await page.evaluate(content);
}
