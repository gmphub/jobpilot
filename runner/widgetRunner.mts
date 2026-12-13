/**
 * Native combobox pass for the runner. Unlike the in-page scripts, every
 * interaction here goes through Playwright, so the ATS receives trusted events
 * and its controlled components actually store the chosen values.
 */
import type { Frame, Page } from 'playwright';
import { bestMatcher, buildMatchers, scoreOption, type AnswerMatcher } from './match.mts';
import { toIsoDate } from './widgets.mts';

export interface WidgetFill {
  kind: 'combobox' | 'date';
  label: string;
  value: string;
}

export interface WidgetSkip {
  kind: 'combobox' | 'date';
  label: string;
  options?: string[];
  note?: string;
}

export interface WidgetReport {
  filled: WidgetFill[];
  unanswered: WidgetSkip[];
}

const SELECTOR = '[role="combobox"], [aria-haspopup="listbox"], input[list], input[type="date"]';
const CLEANUP_SCRIPT = `(function(){var els=document.querySelectorAll('[data-jp-widget], [data-jp-option]');for(var i=0;i<els.length;i++){els[i].removeAttribute('data-jp-widget');els[i].removeAttribute('data-jp-option');}})()`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Embedded document viewers can leave evaluate pending; don't block the application. */
async function bounded<T>(promise: Promise<T>, timeoutMs = 3000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Frame did not respond')), timeoutMs); })]); }
  finally { if (timer) clearTimeout(timer); }
}

function answerFor(label: string, matchers: AnswerMatcher[]): string | null {
  return bestMatcher(label, matchers)?.answer ?? null;
}

interface OptionInfo {
  index: number;
  text: string;
}

/** Tag visible options so they can be clicked through Playwright, and return their text. */
async function visibleOptions(frame: Frame): Promise<OptionInfo[]> {
  return frame.evaluate(OPTIONS_SCRIPT) as Promise<OptionInfo[]>;
}

const OPTIONS_SCRIPT = `(function(){
var options=[].slice.call(document.querySelectorAll('[role="option"], [role="listbox"] li')).filter(function(el){return el.offsetWidth||el.offsetHeight||el.getClientRects().length;});
return options.map(function(el,index){el.setAttribute('data-jp-option',String(index));return {index:index,text:((el.textContent||'')+' '+(el.getAttribute('data-value')||'')).trim()};});
})()`;

function COLLECT_SCRIPT(selector: string): string {
  return `(function(selector){
var labelFor=function(el){
var parts=[];
if(el.getAttribute&&el.getAttribute('aria-label'))parts.push(el.getAttribute('aria-label'));
if(el.id){try{var l=document.querySelector('label[for="'+CSS.escape(el.id)+'"]');if(l)parts.push(l.textContent);}catch(e){}}
var wrap=el.closest?el.closest('label'):null;if(wrap)parts.push(wrap.textContent);
var fieldset=el.closest?el.closest('fieldset'):null;if(fieldset){var lg=fieldset.querySelector('legend');if(lg)parts.push(lg.textContent);}
var box=el.closest?el.closest('[data-testid]'):null;if(box)parts.push(box.getAttribute('data-testid')||'');
return parts.join(' ').replace(/\\s+/g,' ').trim();
};
return [].slice.call(document.querySelectorAll(selector)).filter(function(el){return !el.disabled&&!!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);}).map(function(el){var id='w'+Math.random().toString(36).slice(2);el.setAttribute('data-jp-widget',id);return {id:id,type:el.getAttribute('type'),label:labelFor(el)};});
})(${JSON.stringify(selector)})`;
}

interface Candidate {
  id: string;
  type: string | null;
  label: string;
}

export async function fillWidgetsWithPlaywright(page: Page, answers: Record<string, string>): Promise<WidgetReport> {
  const matchers = buildMatchers(answers);
  const report: WidgetReport = { filled: [], unanswered: [] };
  let counter = 0;
  for (const frame of page.frames()) {
    let candidates: Candidate[] = [];
    try {
      candidates = (await bounded(frame.evaluate(COLLECT_SCRIPT(SELECTOR)))) as Candidate[];
    } catch {
      continue; // inaccessible frame
    }

    for (const candidate of candidates) {
      counter += 1;
      const locator = frame.locator(`[data-jp-widget="${candidate.id}"]`);
      const answer = answerFor(candidate.label, matchers);
      if (candidate.type === 'date') {
        if (!answer) {
          report.unanswered.push({ kind: 'date', label: candidate.label });
          continue;
        }
        const iso = toIsoDate(answer);
        if (!iso) {
          report.unanswered.push({ kind: 'date', label: candidate.label, note: 'ambiguous date; use YYYY-MM-DD' });
          continue;
        }
        await locator.fill(iso).catch(() => undefined);
        report.filled.push({ kind: 'date', label: candidate.label, value: iso });
        continue;
      }
      if (!answer) {
        report.unanswered.push({ kind: 'combobox', label: candidate.label });
        continue;
      }
      try {
        await locator.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => undefined);
        await locator.click({ timeout: 5000 });
        // Searchable comboboxes only list options after typing.
        if (await locator.evaluate((el) => el.tagName === 'INPUT' && !(el as HTMLInputElement).readOnly)) {
          await locator.fill('').catch(() => undefined);
          await locator.type(answer.split(' ')[0], { delay: 25 }).catch(() => undefined);
        }
        let options: OptionInfo[] = [];
        for (let attempt = 0; attempt < 15 && !options.length; attempt += 1) {
          await wait(200);
          options = await visibleOptions(frame);
        }
        if (!options.length) {
          await locator.press('Enter').catch(() => undefined);
          const typed = await locator.inputValue().catch(() => '');
          if (typed && typed.toLowerCase().includes(answer.toLowerCase())) {
            report.filled.push({ kind: 'combobox', label: candidate.label, value: typed });
          } else {
            report.unanswered.push({ kind: 'combobox', label: candidate.label, note: 'no options appeared' });
          }
          continue;
        }
        let best: OptionInfo | null = null;
        let bestScore = 0;
        for (const option of options) {
          const score = scoreOption(option.text, answer);
          if (score > bestScore) {
            best = option;
            bestScore = score;
          }
        }
        if (!best) {
          report.unanswered.push({
            kind: 'combobox',
            label: candidate.label,
            options: options.slice(0, 20).map((option) => option.text),
            note: `no option matches "${answer}"`
          });
          continue;
        }
        await frame.locator(`[data-jp-option="${best.index}"]`).click({ timeout: 5000 });
        await wait(400);
        // Verify the ATS kept the value instead of resetting it: the widget or its
        // nearest container usually renders the chosen text somewhere.
        const current = (
          await locator.evaluate((el) => {
            const container = el.closest('[data-testid], fieldset, .field, .select, div') ?? el.parentElement;
            return `${(el as HTMLInputElement).value ?? ''} ${(el as HTMLElement).innerText ?? ''} ${container?.textContent ?? ''}`;
          })
        )
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .trim();
        const needle = answer.toLowerCase().split(' ')[0];
        if (current.includes(needle)) {
          report.filled.push({ kind: 'combobox', label: candidate.label, value: best.text });
        } else {
          report.unanswered.push({ kind: 'combobox', label: candidate.label, note: 'selection did not stick' });
        }
      } catch {
        report.unanswered.push({ kind: 'combobox', label: candidate.label, note: 'interaction failed' });
      }
    }

    await bounded(frame.evaluate(CLEANUP_SCRIPT)).catch(() => undefined);
  }
  return report;
}
