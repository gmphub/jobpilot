import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { clickNext, fillSkillTags } from '../runner/apply.mts';
import { fillWidgetsWithPlaywright } from '../runner/widgetRunner.mts';

// Local DOM only. Count native submit events even when the browser would
// otherwise navigate nowhere or a page would prevent sending the form.
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const attempts: string[] = [];
  await page.route('**/*', route => {
    attempts.push(route.request().method());
    return route.abort();
  });
  const load = (html: string) => page.setContent(
    '<form id="form" onsubmit="event.preventDefault();document.body.dataset.submitted=1">' + html + '</form>'
  );
  const noSubmit = async (label: string) => {
    assert.equal(await page.locator('body').getAttribute('data-submitted'), null, label);
    assert.deepEqual(attempts, [], label);
  };
  for (const html of [
    '<button>Continue</button>',
    '<button type="submit">Next step</button>',
    '<input type="submit" value="Next">',
    '<button type="button" formaction="/finish">Save and continue</button>',
    '<button type="reset">Continue</button>',
    '</form><button form="form">Next</button>',
    '<button type="button" aria-label="Next">Send</button>',
    '<button type="button" onpointerdown="this.type=\'submit\'">Continue</button>'
  ]) {
    await load(html);
    const result = await clickNext(page, 'generic');
    await noSubmit(html);
    assert.equal(result, 'none', html);
  }
  await load('<button type="button" onclick="this.textContent=\'Advanced\'">Next</button>');
  assert.equal(await clickNext(page, 'generic'), 'next');
  assert.equal(await page.locator('button').textContent(), 'Advanced');
  await noSubmit('safe Next');

  const combo = '<input aria-label="Preferred hours" role="combobox">';
  for (const controls of [
    combo + '<button>Submit application</button>',
    '<button aria-label="Preferred hours" role="combobox">Select hours</button>',
    combo + '<button role="option">40</button>'
  ]) {
    await load(controls);
    const report = await fillWidgetsWithPlaywright(page, { 'Preferred hours': '40' });
    await noSubmit(controls);
    assert.equal(report.filled.length, 0, controls);
    assert.equal(report.unanswered.length, 1, controls);
    if (controls.startsWith(combo)) assert.equal(await page.locator('input').inputValue(), '');
  }
  await load(combo + '<button type="button" role="option" onclick="this.previousElementSibling.value=40">40</button>');
  assert.equal((await fillWidgetsWithPlaywright(page, { 'Preferred hours': '40' })).filled.length, 1);
  await noSubmit('safe option');
  await load('<section><div><input placeholder="Type a skill and press Enter"><button>Add</button></div></section>');
  assert.deepEqual(await fillSkillTags(page, { 'General Skills': 'Accessibility' }), []);
  await noSubmit('skill tag');
  console.log('Navigation, skills and widgets produced zero native form submissions and zero requests.');
} finally {
  await browser.close();
}
