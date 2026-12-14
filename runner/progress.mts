import type { Page } from 'playwright';

// Keep form values, URLs and arbitrary page text out of progress messages.
const stage = String.raw`function(){
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const titles = [...document.querySelectorAll('h1,h2,h3,[role=heading],[aria-current=step],legend')]
    .filter(visible).map(el => el.innerText.trim()).join(' ');
  const step = /\bstep\s+(\d{1,3})\b/i;
  const active = [...document.querySelectorAll('[aria-current=step]')].find(visible)?.innerText || '';
  const numbers = (document.body?.innerText || '').match(/\bstep\s+\d{1,3}\b/gi) || [];
  // Some application dialogs switch between plain paragraphs on the same URL.
  const dialogs = [...document.querySelectorAll('dialog,[role=dialog]')].filter(visible);
  const counters = dialogs.length === 1
    ? [...dialogs[0].innerText.matchAll(/^\s*(\d{1,3})\s*\/\s*(\d{1,3})\s+pages\s*$/gim)] : [];
  const counter = counters.length === 1 && +counters[0][1] > 0 && +counters[0][1] <= +counters[0][2]
    ? counters[0][1] : undefined;
  const number = counter || active.match(step)?.[1] || titles.match(step)?.[1] ||
    (numbers.length === 1 ? numbers[0].match(step)?.[1] : undefined);
  // Step-nav items (aside/nav) merely NAME later steps; they are not an
  // interview surface. Only the main content may pause automation.
  const interview = /\binterview\b/i.test(titles) ||
    [...document.querySelectorAll('button,iframe')].some(el => visible(el) &&
      !el.closest('nav,aside') &&
      /(?:start|begin|resume|voice|video|ai) interview/i.test(el.innerText || el.title || el.getAttribute('aria-label') || ''));
  const kind = interview ? 'interview' : /\breview\b/i.test(titles) && !/please review your profile/i.test(titles) ? 'review' :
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
    if (/^Next: (enabled|disabled|absent|ambiguous), invalid fields: [0-9]+$/.test(message)) return log(message);
    if (/^Next clicked \((trusted|scripted|runner)\)$/.test(message)) return log(message);
    if (!/^(Step \d{1,3} )?(profile|interview|review|form)$/.test(message) || message === previous) return;
    log(previous ? 'Stage changed: ' + previous + ' → ' + message : 'Stage: ' + message);
    previous = message;
    if (message.endsWith('interview')) log('Interview detected. Automation paused for you.');
  });
  const content = String.raw`(() => {
    if (window !== top || window.__jpWatching) return;
    window.__jpWatching = true;
    const read = ${stage};
    let last = '', lastControls = '';
    function report() {
      if (!document.body || !document.body.innerText.trim()) return;
      const current = read();
      if (current !== last) window.__jobpilotProgress(current);
      last = current;
      const dialogs = [...document.querySelectorAll('dialog,[role=dialog]')].filter(el => el.getClientRects().length);
      const scope = dialogs.length === 1 ? dialogs[0] : document;
      const controls = [...scope.querySelectorAll('button,input[type=button],input[type=submit],[role=button]')]
        .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' &&
          /^(next( step)?|continue|save and continue|review)\s*[→›»]?$/i.test((el.getAttribute('aria-label') || el.innerText || el.value || '').trim()));
      const state = controls.length === 0 ? 'absent' : controls.length > 1 ? 'ambiguous' :
        controls[0].matches(':disabled,[aria-disabled=true]') ? 'disabled' : 'enabled';
      const invalid = [...document.querySelectorAll('input:invalid,select:invalid,textarea:invalid,[aria-invalid=true]')]
        .filter(el => el.getClientRects().length).length;
      const message = 'Next: ' + state + ', invalid fields: ' + invalid;
      if (message !== lastControls) window.__jobpilotProgress(message);
      lastControls = message;
    }
    document.addEventListener('click', event => {
      const el = event.target.closest?.('button,input[type=button],input[type=submit],[role=button],a');
      if (!el) return;
      const label = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();
      if (/^(next\b|continue\b|save and continue\b|review$)/i.test(label) && !/submit|send application/i.test(label)) {
        report();
        window.__jobpilotProgress(el.hasAttribute('data-jp-advancing') ? 'Next clicked (runner)' : event.isTrusted ? 'Next clicked (trusted)' : 'Next clicked (scripted)');
      }
    }, true);
    report();
    setInterval(report, 500);
  })()`;
  await page.addInitScript({ content });
  await page.evaluate(content);
}

// Exclude button text and validation messages. A loading spinner or a newly
// enabled control is not evidence that the site accepted a step.
export function stepKey(page: Page) {
  return page.evaluate<string>(`(() => {
    const visible = el => el.getClientRects().length;
    return JSON.stringify([location.pathname, (${stage})(),
      [...document.querySelectorAll('h1,h2,h3,[aria-current=step]')].filter(visible).map(el => el.innerText),
      [...document.querySelectorAll('input:not([type=hidden]),textarea,select')].filter(visible)
        .map(el => [el.name,el.type,el.placeholder])]);
  })()`);
}

export async function waitForTransition(page: Page, before: string, timeout = 6000) {
  const end = Date.now() + timeout;
  let previous = before;
  while (!page.isClosed() && Date.now() < end) {
    await new Promise(resolve => setTimeout(resolve, 300));
    const key = await stepKey(page).catch(() => before);
    if (key !== before && key === previous && await page.evaluate(() =>
      document.readyState !== 'loading' && !!document.body?.innerText.trim() &&
      !document.querySelector('[aria-busy=true]')).catch(() => false)) return true;
    previous = key;
  }
  const invalid = await page.locator('input:invalid:visible,select:invalid:visible,textarea:invalid:visible,[aria-invalid=true]:visible').count().catch(() => null);
  console.log('Next clicked, no stable step change observed. Visible invalid fields:', invalid ?? 'unknown');
  return false;
}
