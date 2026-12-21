import type { Page, Locator } from 'playwright';

export interface AshbyAnswer {
  question: string;
  answer: string;
}

export interface AshbyFillResult {
  filled: string[];
  unanswered: string[];
  uploads: string[];
  warnings: string[];
}

const norm = (value: string) => value.toLocaleLowerCase('en').replace(/[^a-z0-9]+/g, ' ').trim();

function explicitAnswer(label: string, answers: AshbyAnswer[]): string | undefined {
  const target = norm(label);
  const matches = answers.filter((item) => {
    const key = norm(item.question);
    return key && (key === target || target.includes(key) || key.includes(target));
  });
  return matches.length === 1 ? matches[0].answer : undefined;
}

/** Fills Ashby text/select/radio/checkbox controls only from explicit approved answers or identity data. */
export async function fillAshbyForm(
  page: Page,
  identity: { name: string; firstName?: string; lastName?: string; preferredFirstName?: string; country?: string; email: string; phone?: string; location?: string; linkedin?: string; portfolio?: string },
  answers: AshbyAnswer[] = [],
  pdf?: { fileName: string; buffer: Buffer; approved?: boolean }
): Promise<AshbyFillResult> {
  const result: AshbyFillResult = { filled: [], unanswered: [], uploads: [], warnings: [] };
  const labels = await page.locator('label').evaluateAll((els) => els.map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
  const controls = page.locator('input:visible:not([type=hidden]):not([type=submit]), textarea:visible, [role=combobox]:visible, select:visible');
  const count = await controls.count();

  for (let i = 0; i < count; i++) {
    const control = controls.nth(i);
    const meta = await control.evaluate((el) => {
      const e = el as HTMLInputElement;
      const labelled = e.getAttribute('aria-label') || e.getAttribute('placeholder') || '';
      const ids = (e.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      const byId = ids.map((id) => document.getElementById(id)?.textContent || '').join(' ');
      const optionLabel = e.labels ? Array.from(e.labels).map((x) => x.textContent || '').join(' ') : '';
      const group = e.closest('fieldset, [role="group"], [data-testid*="question"], [class*="Field-module"], [class*="field-container"]');
      const legend = group?.querySelector('legend, [data-testid*="question-title"], [class*="question-title"]')?.textContent || '';
      const parent = group?.textContent || '';
      // Native Ashby fields often expose their question only through an associated <label>.
      // Keep that label in the question text, with name/id as reliable fallbacks.
      const text = [labelled, byId, optionLabel, legend, parent, e.name, e.id]
        .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
      return { type: e.type || e.tagName.toLowerCase(), name: e.name || '', id: e.id || '', text, optionText: optionLabel.replace(/\s+/g, ' ').trim() };
    });
    // Some ATS forms (and our Ashby fixture) render an email input without an associated
    // label, name or id. Preserve its semantic type so the identity mapper still fills it.
    const q = meta.text || meta.name || meta.id || meta.type;
    const qn = norm(q);
    if (!qn || /resume|curriculum vitae|cv upload|cover letter/.test(qn)) continue;
    let value: string | undefined;
    const nameParts = identity.name.trim().split(/\s+/).filter(Boolean);
    if (meta.type === 'email' || /email address|email/.test(qn)) value = identity.email;
    else if (/legal first and last name|full name|your name|^name$/.test(qn)) value = identity.name;
    else if (/preferred first name/.test(qn)) value = identity.preferredFirstName || identity.firstName || nameParts[0] || undefined;
    else if (/first name|given name/.test(qn)) value = identity.firstName || nameParts[0] || undefined;
    else if (/last name|family name|surname/.test(qn)) value = identity.lastName || (nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined);
    else if (/country of residence|current country|^country$/.test(qn)) value = identity.country;
    else if (meta.type === 'tel' || /phone number|mobile|telephone/.test(qn)) value = identity.phone;
    else if (/phone country|country code|calling code|dial code/.test(qn)) {
      const dialCode = identity.phone?.match(/^\\s*(\\+\\d{1,4})/)?.[1];
      value = dialCode;
    }
    else if (/linkedin/.test(qn)) value = identity.linkedin;
    else if (/portfolio|personal website/.test(qn)) value = identity.portfolio;
    else if (/^location$|current location|where.*located/.test(qn)) value = identity.location;
    value ??= explicitAnswer(q, answers);
    if (!value) {
      if (/text|textarea|email|tel|combobox|select/.test(meta.type)) result.unanswered.push(q);
      continue;
    }
    try {
      const tag = await control.evaluate((el) => el.tagName.toLowerCase());
      if (tag === 'select') {
        const existing = await control.inputValue();
        const phoneCode = /phone country|country code|calling code|dial code/.test(qn);
        if (existing.trim() && (!phoneCode || !String(value).startsWith('+') || existing.includes(String(value)))) {
          result.warnings.push(`Existing selection preserved for ${q}.`);
          continue;
        }
        const options = await control.locator('option').allTextContents();
        const match = options.filter((x) => norm(x) === norm(value!) || (/^\\+\\d/.test(value!) && x.includes(value!)));
        if (match.length === 1) {
          await control.selectOption({ label: match[0] });
          result.filled.push(q);
        } else result.warnings.push(`No unique option match for ${q}: ${value}`);
      } else {
        const type = await control.getAttribute('type');
        const role = await control.getAttribute('role');
        if (type === 'checkbox' || type === 'radio') {
          const answer = norm(value);
          const optionText = norm(meta.optionText);
          // Never change a choice already selected by the applicant.
          const groupHasSelection = await control.evaluate((el) => {
            const input = el as HTMLInputElement;
            const root = input.form ?? document;
            return Array.from(root.querySelectorAll('input')).some((candidate) => {
              const other = candidate as HTMLInputElement;
              return other.type === input.type && other.name === input.name && other.checked;
            });
          });
          // Match the option label, never the whole fieldset text.
          if (groupHasSelection) {
            result.warnings.push(`Existing choice preserved for ${q}.`);
          } else if (optionText && (optionText === answer || optionText.endsWith(` ${answer}`))) {
            await control.check();
            result.filled.push(q);
          }
        } else if (role === 'combobox') {
          const existing = await control.evaluate((el) => {
            const input = el as HTMLInputElement;
            return ('value' in input ? String(input.value) : el.getAttribute('aria-valuetext') || el.textContent || '').trim();
          });
          const phoneCode = /phone country|country code|calling code|dial code/.test(qn);
          if (existing && (!phoneCode || !String(value).startsWith('+') || existing.includes(String(value)))) {
            result.warnings.push(`Existing selection preserved for ${q}.`);
            continue;
          }
          await control.click();
          const options = page.getByRole('option');
          const optionCount = await options.count();
          const matching: number[] = [];
          for (let oi = 0; oi < optionCount; oi++) {
            const optionText = await options.nth(oi).innerText().catch(() => '');
            if (norm(optionText) === norm(value) || (/^\\+\\d/.test(value) && optionText.includes(value))) matching.push(oi);
          }
          if (matching.length === 1) {
            await options.nth(matching[0]).click();
            result.filled.push(q);
          } else result.warnings.push(`No unique exact combobox option for ${q}: ${value}`);
        } else {
          const existing = await control.inputValue().catch(() => '');
          if (existing.trim()) {
            result.warnings.push(`Existing value preserved for ${q}.`);
            continue;
          }
          await control.fill(value);
          result.filled.push(q);
        }
      }
    } catch (error) {
      result.warnings.push(`Could not fill ${q}: ${String(error).slice(0,160)}`);
    }
  }

  if (pdf) {
    const files = page.locator('input[type=file]');
    const fileCount = await files.count();
    const candidates: number[] = [];
    for (let i = 0; i < fileCount; i++) {
      const label = await files.nth(i).evaluate((el) => {
        const e = el as HTMLInputElement;
        const ids = (e.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
        return [
          e.name, e.id, e.getAttribute('aria-label'), e.getAttribute('accept'),
          ...Array.from(e.labels || [], (l) => l.textContent || ''),
          ...ids.map((id) => document.getElementById(id)?.textContent || ''),
          e.parentElement?.textContent || ''
        ].join(' ').replace(/\s+/g,' ').trim();
      });
      if (/resume|résumé|curriculum vitae|\bcv\b/i.test(label) && !/cover letter|profile photo/i.test(label)) candidates.push(i);
    }
    if (candidates.length === 1) {
      const fileControl = files.nth(candidates[0]);
      const existing = await fileControl.evaluate((el) => Array.from((el as HTMLInputElement).files || []).map((f) => f.name));
      if (existing.length && !pdf.approved) {
        if (existing.includes(pdf.fileName)) result.uploads.push(pdf.fileName);
        else result.warnings.push(`Existing attachment preserved (${existing.join(', ')}); expected ${pdf.fileName}.`);
      } else {
        await fileControl.setInputFiles({ name: pdf.fileName, mimeType: 'application/pdf', buffer: pdf.buffer });
        const attached = await fileControl.evaluate((el) => Array.from((el as HTMLInputElement).files || []).map((f) => f.name));
        if (attached.includes(pdf.fileName)) result.uploads.push(pdf.fileName);
        else result.warnings.push('Resume file selection did not persist.');
      }
    } else {
      result.warnings.push(candidates.length ? 'Multiple resume upload controls found; no file selected.' : 'No clearly labelled resume upload control found.');
    }
  }
  return result;
}
