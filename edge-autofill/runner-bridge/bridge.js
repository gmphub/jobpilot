// The runner holds a Playwright handle to this extension page. There are no
// content-script listeners, web-accessible resources or postMessage commands.
window.runnerTabId = async () => (await chrome.tabs.getCurrent()).id;
window.runnerCommand = async ({ tabId, command }) => {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [0] }, world: 'ISOLATED', func: inspect, args: [command]
  });
  return frame?.result;
};

// Serialized by chrome.scripting. Everything in this function runs in the
// extension's isolated world, including the read-back and one-use action seal.
async function inspect(cmd) {
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const visible = el => el.getClientRects().length > 0 && el.checkVisibility({
    checkVisibilityCSS: true, checkOpacity: true
  });
  const all = selector => [...document.querySelectorAll(selector)];
  const labelText = el => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('input,select,textarea,button,script,style').forEach(x => x.remove());
    return clean(copy.textContent);
  };
  const labels = el => clean((el.getAttribute('aria-labelledby') || '').split(/\s+/)
    .map(id => document.getElementById(id)?.innerText || '').join(' ')) ||
    clean(el.getAttribute('aria-label')) || [...(el.labels || [])].map(labelText).join(' ');
  const actionText = el => clean(el.innerText || el.value || labels(el));
  const controls = all('input:not([type=hidden],[type=submit],[type=button],[type=reset]),select,textarea')
    .filter(el => visible(el) || el.required || el.getAttribute('aria-required') === 'true' ||
      (el.type === 'checkbox' && el.checked) ||
      (el.type === 'file' && (el.files.length || [...el.labels].some(visible))));
  const elements = [];
  const files = [];
  const fields = [];
  const seen = new Set();
  for (const el of controls) {
    if (seen.has(el)) continue;
    const select = el.tagName === 'SELECT';
    const radio = el.type === 'radio';
    const kind = select ? 'select' : el.type;
    const group = radio && el.name ? controls.filter(x => x.type === 'radio' &&
      x.name === el.name && x.form === el.form) : [el];
    group.forEach(x => seen.add(x));
    const box = el.closest('fieldset,[role=radiogroup],.field,.form-group');
    const legend = box?.querySelector('legend,[role=heading],.label,label:not(:has(input,select,textarea))');
    const prompt = radio ? (box && (labels(box) || legend?.innerText)) : labels(el);
    const raw = clean(prompt || legend?.innerText || el.placeholder || el.name || el.id);
    const required = group.some(x => x.required || x.getAttribute('aria-required') === 'true') ||
      box?.getAttribute('aria-required') === 'true' || /\*|\brequired\b/i.test(raw.replace(/not required/gi, ''));
    const choices = select ? [...el.options].filter(o => o.value && !o.matches(':disabled')) :
      radio ? group.filter(x => !x.matches(':disabled')) : [];
    const option = x => clean(select ? x.label : labels(x) || x.value);
    const file = el.files?.[0];
    const value = select ? (el.value ? option(el.selectedOptions[0]) : '') :
      radio ? group.filter(x => x.checked).map(option).join('') :
      kind === 'checkbox' ? (el.checked ? 'checked' : '') :
      kind === 'file' ? file?.name || '' :
      kind === 'password' || el.autocomplete === 'one-time-code' ? '' : el.value;
    elements.push({ el, choices });
    files.push(file);
    fields.push({
      label: clean(raw.replace(/\s*\*+\s*$/, '')), required, kind, value,
      credential: kind === 'password' || el.autocomplete === 'one-time-code',
      options: choices.map(option), maxLength: el.maxLength >= 0 ? el.maxLength : undefined,
      invalid: group.some(x => x.validity?.valid === false || x.getAttribute('aria-invalid') === 'true'),
      unsupported: group.every(x => x.matches(':disabled') || x.readOnly) || !!el.multiple ||
        (kind !== 'file' && !visible(el)) || el.getAttribute('role') === 'combobox' || (radio && !prompt),
      form: el.form?.action || '', target: el.form?.target || ''
    });
  }

  const buttons = all('button,input[type=submit],input[type=button],a[href],[role=button]').filter(visible);
  const candidates = buttons.flatMap(el => {
    const text = actionText(el);
    const kind = /^(?:submit(?: (?:my |your )?application)?|send application|finish application|invia candidatura)$/i.test(text)
      ? 'submit' : /^(?:next(?: step)?|continue|review(?: application)?|save (?:and|&) continue|avanti|continua)$/i.test(text)
      ? 'next' : /^(?:apply(?: now| for this (?:job|position))?|start application|candidati)$/i.test(text) &&
        !fields.length && el.tagName === 'A' ? 'open' : '';
    if (!kind || (kind === 'submit' && el.tagName === 'A')) return [];
    // Inside a form <button> defaults to submit, even when labelled Continue.
    // Seal navigation safety with the snapshot so a late type change also stops the click.
    const navigation = el.matches('a[href]') || (el.matches('button,input') && el.type === 'button' &&
      !el.matches('[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate]'));
    return [{ el, action: { kind, text, disabled: el.matches(':disabled,[aria-disabled=true]'),
      link: el.tagName === 'A', ambiguousNext: kind === 'next' && !navigation,
      url: el.href || (el.hasAttribute('formaction') && el.formAction) || el.form?.action || location.href,
      target: el.target || el.formTarget || el.form?.target || document.querySelector('base[target]')?.target || '',
      wrongForm: elements.some(x => x.el.form !== el.form) }}];
  });
  const snapshot = {
    url: location.href, title: document.title, text: document.body.innerText.slice(0, 100000),
    unsupported: all('iframe,[contenteditable=true],[role=listbox],[role=radiogroup]:not(:has(input[type=radio])),[role=checkbox]:not(input),[role=combobox]:not(input,select)')
      .some(el => visible(el) && (el.tagName !== 'IFRAME' || el.clientHeight > 120 || /captcha/i.test(el.src + el.title))),
    overflow: document.body.innerText.length > 100000,
    fields, actions: candidates.map(x => x.action)
  };
  // Seal both visible labels and their underlying values, plus hidden form
  // controls (e.g. requisition IDs). Only the isolated world holds this data.
  const bindings = elements.map(({el,choices}) => [el.name, choices.map(x => x.value)]);
  const hidden = all('input[type=hidden]').map(el => [el.name, el.value]);
  const serial = JSON.stringify([snapshot, bindings, hidden]);
  const previous = globalThis.jobpilotRead;
  delete globalThis.jobpilotRead;
  if (cmd.mode === 'read') {
    const token = crypto.randomUUID();
    globalThis.jobpilotRead = { token, serial, files };
    for (const [i, file] of files.entries()) {
      if (!file || file.size > 12 * 1024 * 1024) continue;
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      fields[i].sha256 = [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
    }
    return { ...snapshot, token };
  }
  if (!previous || previous.token !== cmd.token || previous.serial !== serial ||
      files.some((file, i) => previous.files[i] !== file)) return false;
  if (cmd.mode === 'fill') {
    const field = fields[cmd.index];
    if (!field?.required || field.unsupported) return false;
    const { el, choices } = elements[cmd.index];
    const answer = cmd.answer;
    if (field.kind === 'file') {
      if (typeof answer === 'string' || field.value) return false;
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(answer.base64), c => c.charCodeAt(0))],
        answer.name, {type: 'application/pdf'}));
      el.files = transfer.files;
    } else if (typeof answer !== 'string' || !answer.trim()) return false;
    else if (field.kind === 'radio' || field.kind === 'select') {
      const match = field.options.indexOf(answer);
      if (match < 0 || field.options.lastIndexOf(answer) !== match) return false;
      if (field.kind === 'radio') { choices[match].click(); return true; }
      el.selectedIndex = choices[match].index;
    } else if (['text', 'tel', 'number', 'email', 'date', 'url', 'textarea'].includes(field.kind)) {
      el.value = answer;
    } else return false;
    for (const type of ['input', 'change', 'blur']) el.dispatchEvent(new Event(type, {bubbles:true}));
    return true;
  }
  if (candidates.length !== 1 || candidates[0].action.kind !== cmd.mode ||
      candidates[0].action.disabled || candidates[0].action.ambiguousNext) return false;
  candidates[0].el.click();
  return true;
}
