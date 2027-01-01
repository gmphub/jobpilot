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
  const container = '.ashby-application-form-field-entry,.form-group,.field,[data-field],fieldset';
  const marker = el => el && (el.matches('[aria-required=true],[data-required=true],.required,[class*="_required_"]') ||
    /[*✱]/.test(getComputedStyle(el, '::after').content));
  // Teamtailor posts to a shared /applications endpoint. Verify the form's
  // own job selector before exposing any special controls on this route.
  const teamJob = /^https:\/\/(?:[a-z0-9-]+\.teamtailor\.com|careers\.investengine\.com|careers\.belkadigital\.com)\/jobs\/([1-9]\d{4,12})-[a-z0-9-]+\/applications\/new\/?$/.exec(location.href);
  const team = teamJob && document.querySelector('form#job-application-form');
  const teamItalian = !!team && /^it(?:-IT)?$/i.test(document.documentElement.lang);
  const consent = team?.querySelector('input[type=checkbox][name="candidate[consent_given]"]');
  // The provider initially hides consent and the submitter together. Wait
  // for its own controller, never remove the hidden state or act through it.
  const resume = team?.querySelector('#upload_resume_field[data-controller~="forms--inputs--upload"]');
  // Teamtailor adds both Dropzone file inputs and the phone widget after
  // DOMContentLoaded. A review or write must see the initialized controls.
  const uploadWidgets = team ? [...team.querySelectorAll('[data-controller~="forms--inputs--upload"]')]
    .filter(box => box.querySelector('template[data-forms--inputs--upload-target=templatePreview]')) : [];
  const picker = '[data-forms--inputs--upload-target=trigger] input.dz-hidden-input[type=file]';
  const teamLoading = consent?.closest('[data-controller~="common--modal"]')?.style.display === 'none' ||
    uploadWidgets.some(box => !box.querySelector(picker)) ||
    !!team?.querySelector('input[data-controller~=phone-input][data-phone-input-initialized-value=false]');
  const isTeam = el => !!team && el.form === team;
  // These portals use a JS submit handler, not a native form action. Bind
  // their form, tenant, job and submitter before recognizing custom fields.
  const personio = /^https:\/\/[a-z0-9-]+\.jobs\.personio\.(?:de|com)\/job\/([1-9]\d{2,13})\/apply$/.exec(location.href);
  const recruitee = /^https:\/\/[a-z0-9-]+\.recruitee\.com\/o\/([a-z0-9-]+)\/c\/new$/.exec(location.href);
  const form = (personio || recruitee) && document.forms.length === 1 && document.forms[0];
  const isPortal = el => !!form && el.form === form;
  let client;
  if (form && !form.matches('[action],[method],[target],[onsubmit]') && form.action === location.href &&
      form.method === 'get' && !document.querySelector('base') &&
      ![...form.elements].some(x => x.matches('[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate]'))) {
    if (personio && form.matches('form[class*="DynamicForm_formContainer"]') &&
        form.querySelector('input[type=email][name=email]') &&
        form.querySelector('input[type=file][name="documents.cv"]#doc-input-cv'))
      client = {kind:'personio',id:personio[1]};
    if (recruitee && form.id === 'offer-application-form' &&
        form.querySelector('input[type=email][name="candidate.email"]') &&
        form.querySelector('input[type=file][name="candidate.cv"]')) {
      try {
        const app = form.closest('[data-component=PublicApp][data-props]');
        const offer = JSON.parse(app.dataset.props).appConfig.offer;
        if (offer.slug === recruitee[1] && offer.status === 'published' && Number.isSafeInteger(offer.id) && offer.id > 0)
          client = {kind:'recruitee',id:String(offer.id)};
      } catch { /* Missing or unbound application metadata. */ }
    }
  }
  const controls = all('input:not([type=hidden],[type=submit],[type=button],[type=reset]),select,textarea')
    .filter(el => visible(el) || el.required || el.getAttribute('aria-required') === 'true' ||
      (el.type === 'checkbox' && (el.checked || isTeam(el))) ||
      (el.type === 'radio' && [...el.labels].some(visible)) ||
      (el.type === 'file' && (isPortal(el) || el.files.length || [...el.labels].some(visible) || el.closest(container))));
  const elements = [];
  const files = [];
  const fields = [];
  const seen = new Set();
  const owned = new Set();
  let unbound = teamLoading || !!(form && !client && form.method !== 'post');
  if (team) {
    const ids = [...team.elements].filter(el => /^candidate\[job_applications_attributes\]\[\d+\]\[job_id\]$/.test(el.name));
    const checks = [...team.elements].filter(el => el.name === 'candidate[consent_given]');
    const future = [...team.elements].filter(el => el.name === 'candidate[consent_given_future_jobs]');
    if (future.length && (future.length !== 2 || future[0].type !== 'hidden' || future[0].value !== '0' ||
        future[1].type !== 'checkbox' || future[1].checked || future[1].required)) unbound = true;
    const policy = consent?.labels[0];
    const urls = policy?.querySelectorAll('a');
    if (team.method !== 'post' || team.action !== location.origin + '/applications' ||
        ids.length !== 1 || ids[0].name !== 'candidate[job_applications_attributes][0][job_id]' ||
        ids[0].type !== 'hidden' || ids[0].value !== teamJob[1] ||
        !consent || !isTeam(consent) || consent.id !== 'candidate_consent_given' || consent.value !== '1' ||
        checks.length > 2 || checks.at(-1) !== consent ||
        checks.some(el => el !== consent && (el.type !== 'hidden' || el.value !== '0')) ||
        consent.labels.length !== 1 || !visible(policy) || urls.length !== 1 ||
        !visible(urls[0]) || labelText(urls[0]) !== (teamItalian ? 'Informativa sulla Privacy' : 'Privacy Policy') ||
        urls[0].href !== location.origin + '/privacy-policy' ||
        !policy.querySelector('[data-asterisk=true]') || !resume) unbound = true;
  }
  // A pair of buttons may back one hidden checkbox. Only explicit non-submitting
  // controls with an observable mutually exclusive selection are actionable.
  for (const box of all('[role=group],[role=radiogroup]').filter(visible)) {
    const radio = box.matches('[role=radiogroup]');
    const group = [...box.querySelectorAll('button,[role=radio]')].filter(visible);
    if (!radio && !group.some(x => x.hasAttribute('aria-pressed') || /^(yes|no)$/i.test(actionText(x)))) continue;
    if (radio && box.querySelector('input[type=radio]')) continue;
    const attr = radio ? 'aria-checked' : 'aria-pressed';
    const title = box.closest(container)?.querySelector('.ashby-application-form-question-title,legend,.label,label');
    const name = labels(box) || title?.innerText;
    const choices = group.map(actionText);
    const form = box.closest('form');
    if (!name || group.length < 2 || new Set(choices).size !== group.length ||
      (!radio && choices.map(x=>x.toLowerCase()).sort().join() !== 'no,yes') ||
      group.some(x => !x.matches('button[type=button]') || x.form !== form || !/^(?:false|true)$/.test(x.getAttribute(attr)) ||
        x.matches('[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate]') ||
        (!radio && x.dataset.option && x.dataset.option.toLowerCase() !== actionText(x).toLowerCase())) ||
      group.filter(x=>x.getAttribute(attr)==='true').length > 1) {
      unbound = true;
      continue;
    }
    const backing = [...box.querySelectorAll('input[type=checkbox]')];
    if (backing.length > 1 || backing.some(x => visible(x) || x.form !== form || x.labels?.length)) {
      unbound = true;
      continue;
    }
    backing.forEach(x => seen.add(x));
    owned.add(box);
    const required = !!(marker(box) || marker(title) || marker(box.closest(container)) || backing[0]?.required ||
      /[*✱]|\brequired\b/i.test(name.replace(/not required/gi,'')));
    const selected = group.find(x=>x.getAttribute(attr)==='true');
    const enabled = group.filter(x=>!x.matches(':disabled,[aria-disabled=true]'));
    // An introductory heading alone is not the whole question. Include
    // adjacent disclosure text so reviewed answers bind its exact scope.
    const extra = title && (box.closest(container)?.querySelector('.ashby-application-form-question-description') ||
      (/disclosure|consent/i.test(name) && box.closest(container)?.querySelector('p')));
    const label = clean(name.replace(/\s*[*✱]+\s*$/, ''));
    const detail = clean(extra?.innerText);
    elements.push({el:group[0],choices:enabled});
    files.push(undefined);
    fields.push({
      label:detail && !label.includes(detail) ? label+' '+detail : label, required, kind:'radio', value:selected ? actionText(selected) : '',
      options:enabled.map(actionText), invalid:box.matches('[aria-invalid=true]') ||
        (!!backing[0]?.checked && (!selected || /^no$/i.test(actionText(selected)))), credential:false,
      unsupported:!enabled.length, form:form?.action || '', target:form?.target || ''
    });
  }
  for (const el of controls) {
    if (seen.has(el)) continue;
    // Ignore only the separate cookie settings, never alter those choices.
    if (team && !el.form && !el.name && el.type === 'checkbox' &&
        ((el.id === 'strictly_necessary' && el.disabled) || (el.id === 'analytics' && !el.checked))) continue;
    // The unnamed, transparent picker is not a second CV field. Retain
    // the existing upload, preview and server-reference checks below.
    if (isTeam(el) && resume?.contains(el) && el.type === 'file' && uploadWidgets.includes(resume)) {
      if (el !== resume.querySelector(picker) || el.id !== 'candidate_resume_remote_url' ||
          !el.required || el.multiple || el.name || el.files.length || visible(el) || el.hasAttribute('form') ||
          el.disabled !== !!globalThis.jobpilotResume) unbound = true;
      continue;
    }
    if (resume?.contains(el) && el.name === 'candidate[resume_remote_url]' && !visible(el)) continue;
    // A closed country-code button is part of the international phone
    // input. Never touch the menu or accept a prefix that disagrees.
    if (isTeam(el) && el.name === 'candidate[phone]' && el.type === 'tel' && el.matches('[data-controller~=phone-input]')) {
      const button = el.closest('.iti')?.querySelector('button.iti__selected-country[type=button][role=combobox][aria-expanded=false]');
      if (button && isTeam(button) && !button.matches('[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate]')) {
        const code = /\+\d{1,3}$/.exec(button.title)?.[0];
        if (el.value && (!code || !el.value.startsWith(code))) unbound = true;
        owned.add(button);
      }
    }
    const teamLocation = isTeam(el) && el.type === 'checkbox' && el.name === 'candidate[location_ids][]';
    const privacy = el === consent;
    const select = el.tagName === 'SELECT';
    const radio = teamLocation || el.type === 'radio';
    const combo = !select && el.matches('input[role=combobox]');
    const kind = privacy ? 'application-consent' : teamLocation ? 'radio' : select ? 'select' : combo ? 'combobox' : el.type;
    const box = el.closest(container);
    const radioBox = radio ? el.closest('[role=radiogroup],fieldset') : null;
    const group = radio && el.name ? controls.filter(x => x.type === el.type &&
      x.name === el.name && x.form === el.form) : [el];
    group.forEach(x => seen.add(x));
    const legend = box?.querySelector('.ashby-application-form-question-title,legend,[role=heading],.label,label:not(:has(input,select,textarea))') ||
      radioBox?.querySelector('legend,[role=heading],.label') ||
      (combo && el.parentElement?.parentElement?.querySelectorAll('input[role=combobox]').length===1
        ? el.parentElement.parentElement.querySelector('label:not(:has(input))') : null);
    let prompt = isTeam(el) && radio && legend ? labelText(legend) :
      isTeam(el) && el.labels?.length === 1 ? labelText(el.labels[0]) : radio ? ((radioBox && labels(radioBox)) || (box && labels(box)) || legend?.innerText) :
      labels(el) || legend?.innerText;
    let portalRequired = false, phoneCountry;
    let file = el.files?.[0];
    if (isPortal(el) && personio) {
      const owner = el.closest('[role=group][aria-labelledby]');
      const ownerLabel = owner && document.getElementById(owner.getAttribute('aria-labelledby'));
      const groupLabel = ownerLabel && owner.contains(ownerLabel) ? labelText(ownerLabel) : '';
      if (owner?.classList.contains('name-group-container') && /^Name\s*\*\s*\(required\)$/i.test(groupLabel) &&
          ((el.name === 'first_name' && prompt === 'First') || (el.name === 'last_name' && prompt === 'Last'))) {
        prompt += ' name';
        portalRequired = true;
      }
      if (el.name === 'documents.cv' && kind === 'file') {
        if (!owner || !/^CV\s*\*\s*\(required\)$/i.test(groupLabel) || prompt !== 'Upload CV' ||
            !visible(owner) || !el.accept.split(',').includes('.pdf') ||
            owner.querySelectorAll('input[type=file]').length !== 1) unbound = true;
        portalRequired = true;
        // The input is replaced on selection. Preserve the actual File only
        // while this same group displays exactly that one selected document.
        const saved = globalThis.jobpilotSelectedCv;
        const items = owner?.querySelectorAll('[role=listitem]') || [];
        if (items.length || saved) {
          const item = items[0];
          if (items.length !== 1 || !saved || saved.owner !== owner || !visible(item) ||
              item.closest('[role=list]')?.getAttribute('aria-label') !== 'Selected files for CV' ||
              item.querySelector('span')?.textContent !== saved.file.name ||
              item.querySelector('button[type=button]')?.getAttribute('aria-label') !== 'Remove '+saved.file.name ||
              (file && file !== saved.file) || owner.querySelector('[role=alert]')) unbound = true;
          else file = saved.file;
        }
      } else if (kind === 'file' && owner && (/[*✱]|\brequired\b/i.test(groupLabel) || owner.querySelector('[role=listitem]'))) {
        unbound = true;
      }
    }
    if (isPortal(el) && recruitee && el.name === 'candidate.cv' && kind === 'file') {
      if (el.labels.length !== 1 || !/^CV or resume\s*\*$/i.test(labelText(el.labels[0]))) unbound = true;
      else { prompt = labelText(el.labels[0]); portalRequired = true; }
    }
    if (isPortal(el) && recruitee && el.name === 'candidate.phone' && kind === 'tel') {
      const box = el.closest('.PhoneInput');
      const button = box?.querySelector('button[type=button][role=combobox][aria-expanded=false][aria-haspopup=listbox]');
      if (button && isPortal(button) && button.id === 'country-select-'+el.id && visible(button) &&
          button.getAttribute('aria-label') === 'Select country calling code: '+actionText(button)) {
        owned.add(button);
        phoneCountry = actionText(button);
        if (/^\+\d{1,3}$/.test(el.value) &&
            (el.value !== el.defaultValue || !((phoneCountry === 'Belgium' && el.value === '+32') ||
              (phoneCountry === 'Italy' && el.value === '+39')))) unbound = true;
      } else unbound = true;
    }
    const raw = clean(prompt || el.placeholder || el.name || el.id);
    const required = !!(portalRequired || (isTeam(el) && el.closest('[data-question-mandatory=true]')) ||
      group.some(x => x.required || marker(x) || [...(x.labels || [])].some(marker)) || marker(box) || marker(radioBox) || marker(legend) ||
      /[*✱]|\brequired\b/i.test(raw.replace(/not required/gi, '')));
    // An open list may be portalled outside the form. Require its explicit
    // ownership or a unique list in this control's own field container.
    let list;
    if (combo && el.getAttribute('aria-expanded') !== 'false') {
      const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
      let lists = id ? all('[role=listbox]').filter(x=>x.id===id) :
        box?.querySelectorAll('input[role=combobox]').length===1 ? [...box.querySelectorAll('[role=listbox]')] : [];
      // A portal without aria-controls is safe only when this focus opened
      // the sole visible list and no other input claims ownership.
      if (!id && !lists.length && globalThis.jobpilotSearch===el && document.activeElement===el &&
          el.getAttribute('aria-expanded')==='true' && all('[role=combobox][aria-expanded=true]').length===1) {
        lists = all('[role=listbox]').filter(visible);
        if (lists.length===1 && lists[0].id && all('[aria-controls],[aria-owns]').some(x=>
          [x.getAttribute('aria-controls'),x.getAttribute('aria-owns')].includes(lists[0].id))) lists=[];
      }
      if (lists.length===1 && visible(lists[0]) && !owned.has(lists[0])) {
        list=lists[0];
        owned.add(list);
      }
    }
    const choices = select ? [...el.options].filter(o => o.value && !o.matches(':disabled')) :
      radio ? group.filter(x => !x.matches(':disabled')) :
      list ? [...list.querySelectorAll('[role=option]')].filter(x=>visible(x) && !x.matches(':disabled,[aria-disabled=true]')) : [];
    const option = x => clean(combo ? x.innerText : select ? x.label : labels(x) || x.value);
    let label = isTeam(el) ? clean(raw.replace(/\s*\*\s*(?:Required\.?)?\s*$/i,'').replace(/^Required\.\s*/,''))
      : clean(raw.replace(isPortal(el) ? /\s*[*✱]+\s*(?:\(required\))?\s*$/i : /\s*[*✱]+\s*$/, ''));
    if (teamItalian && isTeam(el)) {
      label = clean(label.replace(/^Obbligatorio\.\s*/,'').replace(/\s*\*\s*Obbligatorio(?=\s|$)/,' '));
      if (label === 'Link al portfolio' && /^(text|url|textarea)$/.test(kind)) label = 'Portfolio link';
    }
    if (teamLocation && (label !== 'Locations' || !required || group.length !== 2 ||
        choices.length !== 2 || choices.map(option).sort().join() !== 'Europe,London' ||
        new Set(group.map(x => x.value)).size !== 2 || group.some(x => x.checked && option(x) !== 'Europe'))) unbound = true;
    const value = select ? (el.value ? option(el.selectedOptions[0]) : '') :
      radio ? group.filter(x => x.checked).map(option).join('') :
      privacy ? (el.checked ? 'Yes' : '') :
      kind === 'checkbox' ? (el.checked ? 'checked' : '') :
      kind === 'file' ? file?.name || '' :
      kind === 'password' || el.autocomplete === 'one-time-code' ? '' : el.value;
    elements.push({ el, choices });
    files.push(file);
    fields.push({
      label, required, kind, value,
      phoneCountry,
      policyUrl: privacy ? el.labels[0]?.querySelector('a')?.href : undefined,
      teamLocation: teamLocation || undefined,
      credential: el.type === 'password' || el.autocomplete === 'one-time-code',
      options: privacy ? ['Yes','No'] : choices.map(option), maxLength: el.maxLength >= 0 ? el.maxLength : undefined,
      min: kind==='number' && el.min && Number.isFinite(+el.min) ? +el.min : undefined,
      max: kind==='number' && el.max && Number.isFinite(+el.max) ? +el.max : undefined,
      invalid: group.some(x => x.validity?.valid === false || x.getAttribute('aria-invalid') === 'true'),
      unsupported: group.every(x => x.matches(':disabled,[aria-disabled=true]') || (x.readOnly && !combo)) ||
        (!!el.multiple && !(isPortal(el) && personio && el.name === 'documents.cv' && kind === 'file' && el.files.length <= 1)) ||
        (kind !== 'file' && !visible(el) && !((radio || privacy) && [...el.labels].some(visible))) ||
        (radio && (!prompt || group.some(x=>x.closest(container)!==box))) ||
        (combo && (!prompt || !['text','search'].includes(el.type) || choices.some(x=>
          x.closest('a,button:not([type=button]),[formaction]') || x.querySelector('a,button,input,textarea,select')))),
      form: el.form?.action || '', target: el.form?.target || ''
    });
  }

  // Teamtailor's CV uploader is a Dropzone, separate from optional
  // attachments. It emits a form-bound remote reference only after upload.
  const uploadRef = () => {
    const refs = [...team.elements].filter(x => x.name === 'candidate[resume_remote_url]');
    const names = resume.querySelectorAll('[data-dz-name]');
    if (refs.length !== 1 || names.length !== 1 || refs[0].disabled || !refs[0].value ||
        !resume.contains(refs[0]) || !visible(names[0]) || resume.querySelector('.dz-error') ||
        (!resume.querySelector('.dz-success') && !/^https:\/\//.test(refs[0].value))) return;
    return {ref:refs[0].value, name:clean(names[0].textContent)};
  };
  if (resume) {
    const triggers = resume.querySelectorAll('[data-forms--inputs--upload-target=trigger]');
    const label = resume.querySelector('label[for=candidate_resume_remote_url]');
    const saved = globalThis.jobpilotResume;
    const proof = uploadRef();
    const file = proof && saved?.owner === resume && proof.ref === saved.ref && proof.name === saved.file.name
      ? saved.file : undefined;
    const cvLabel = teamItalian ? /^Carica il CV\s*\*\s*Obbligatorio$/ : /^Upload CV\s*\*\s*Required$/;
    if (triggers.length !== 1 || !label || !cvLabel.test(labelText(label)) ||
        resume.getAttribute('data-forms--inputs--upload-max-files-value') !== '1' ||
        resume.getAttribute('data-forms--inputs--upload-required-value') !== 'true' ||
        (!file && (!visible(triggers[0]) || saved || resume.querySelector('[data-dz-name]') ||
          [...team.elements].some(x => x.name === 'candidate[resume_remote_url]')))) unbound = true;
    else {
      elements.push({el:triggers[0],choices:[],upload:resume});
      files.push(file);
      fields.push({label:'Upload CV',kind:'file',required:true,value:file?.name || '',options:[],
        invalid:false,credential:false,unsupported:false,form:team.action,target:team.target});
    }
  }

  const buttons = all('button,input[type=submit],input[type=button],a[href],[role=button]').filter(visible);
  const candidates = buttons.flatMap(el => {
    const text = actionText(el);
    const bound = client && isPortal(el) && el.matches('button[type=submit]') &&
      (personio ? text === 'Submit Application' : text === 'Send' && el.dataset.testid === 'submit-application-form-button');
    const teamSubmit = teamItalian && isTeam(el) && el.matches('input[type=submit][name=commit]') && text === 'Invia la candidatura';
    const kind = bound || teamSubmit || /^(?:submit(?: (?:my |your )?application)?|send application|finish application|invia candidatura)$/i.test(text)
      ? 'submit' : /^(?:next(?: step)?|continue|review(?: application)?|save (?:and|&) continue|avanti|continua)$/i.test(text)
      ? 'next' : /^(?:apply(?: now| for this (?:job|position))?|start application|candidati)$/i.test(text) &&
        !fields.length && el.tagName === 'A' ? 'open' : '';
    if (!kind || (kind === 'submit' && el.tagName === 'A')) return [];
    // Inside a form <button> defaults to submit, even when labelled Continue.
    // Seal navigation safety with the snapshot so a late type change also stops the click.
    const navigation = el.matches('a[href]') || (el.matches('button,input') && el.type === 'button' &&
      !el.matches('[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate]'));
    const uploading = elements.some(x => x.el.type === 'file' && x.el.files?.length &&
      (x.el.closest(container)?.matches('[aria-busy=true]') ||
        [...(x.el.closest(container)?.querySelectorAll('[role=progressbar],[aria-busy=true]') || [])].some(visible)));
    return [{ el, action: { kind, text, disabled: uploading || el.matches(':disabled,[aria-disabled=true]'),
      client: bound ? client : undefined,
      link: el.tagName === 'A', ambiguousNext: kind === 'next' && !navigation,
      // Seal both the native form default and a submitter override. DOM
      // properties normalize missing or invalid method attributes to GET.
      ownerMethod: el.form?.method || '',
      method: el.hasAttribute('formmethod') ? el.formMethod : el.form?.method || '',
      url: el.href || (el.hasAttribute('formaction') && el.formAction) || el.form?.action || location.href,
      target: el.target || el.formTarget || el.form?.target || document.querySelector('base[target]')?.target || '',
      wrongForm: elements.some((x,i) => (x.upload ? team : x.el.form) !== el.form && !(fields[i].kind==='file' &&
        !fields[i].required && !fields[i].value && /^autofill (?:from|with) (?:your )?(?:resume|cv)$/i.test(fields[i].label))) }}];
  });
  const snapshot = {
    teamLoading,
    // A Turbo update can leave the URL unchanged or place a visible
    // acknowledgement next to another control. Check before the click too.
    ...(team || (cmd.mode === 'read' && cmd.receipt === true) ? {
      applicationOpen: !!document.querySelector('form#job-application-form'),
      receiptHeadings: all('h1,h2,h3,h4,p,[role=heading],[role=status],[role=alert],div,span')
        .filter(el=>(!el.matches('div,span') || !el.childElementCount || el.hasAttribute('role')) &&
          /candidatura|application|applying/i.test(el.textContent) && visible(el))
        .map(el=>clean(el.innerText)).filter(line=>line && line.length <= 160).slice(0,32)
    } : {}),
    url: location.href, title: document.title, text: document.body.innerText.slice(0, 100000),
    unsupported: unbound || all('iframe,[contenteditable=true],[role=listbox],[role=radiogroup]:not(:has(input[type=radio])),[role=checkbox]:not(input),[role=combobox]:not(input,select)')
      .some(el => !owned.has(el) && visible(el) && (el.tagName !== 'IFRAME' || el.clientHeight > 120 || /captcha/i.test(el.src + el.title))),
    overflow: document.body.innerText.length > 100000,
    fields, actions: candidates.map(x => x.action)
  };
  // Seal both visible labels and their underlying values, plus hidden form
  // controls (e.g. requisition IDs). Only the isolated world holds this data.
  const bindings = elements.map(({el,choices}) => [el.id, el.name, el.getAttribute('aria-controls'),
    choices.map(x => [x.id,x.value,x.getAttribute('data-option'),x.getAttribute('data-value')])]);
  const hidden = all('input[type=hidden],input[type=checkbox]').map(el => [el.name, el.value, el.checked]);
  // Teamtailor's late social button styles alter indentation but not
  // wording. Retain every word, internal space and line break.
  const sealed = team ? {...snapshot,text:snapshot.text.replace(/^[ \t]+/gm,'')} : snapshot;
  const serial = JSON.stringify([sealed, bindings, hidden]);
  const previous = globalThis.jobpilotRead;
  delete globalThis.jobpilotRead;
  if (cmd.mode === 'read') {
    const token = crypto.randomUUID();
    globalThis.jobpilotRead = { token, serial, files, elements, candidates };
    for (const [i, file] of files.entries()) {
      if (!file || file.size > 12 * 1024 * 1024) continue;
      const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      fields[i].sha256 = [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
    }
    return { ...snapshot, token };
  }
  if (!previous || previous.token !== cmd.token || previous.serial !== serial ||
      files.some((file, i) => previous.files[i] !== file) ||
      elements.some(({el,choices},i) => el!==previous.elements[i].el ||
        choices.some((option,j)=>option!==previous.elements[i].choices[j])) ||
      candidates.some(({el},i)=>el!==previous.candidates[i].el)) return false;
  if (snapshot.actions.some(a => (a.kind === 'submit' || fields.some(f => f.form)) &&
      (a.ownerMethod !== 'post' || a.method !== 'post') && !a.client)) return false;
  if (client && (unbound || candidates.length !== 1 || !candidates[0].action.client || cmd.client !== client.id)) return false;
  if (cmd.mode === 'search') {
    const field = fields[cmd.index];
    if (field?.kind !== 'combobox' || !field.required || field.unsupported || field.value ||
      typeof cmd.query !== 'string') return false;
    const {el} = elements[cmd.index];
    globalThis.jobpilotSearch = el;
    el.focus({preventScroll:true});
    if (cmd.query && !el.readOnly) {
      el.value = cmd.query;
      el.dispatchEvent(new Event('input',{bubbles:true}));
    }
    el.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',code:'ArrowDown',bubbles:true,cancelable:true}));
    return true;
  }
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
      if (elements[cmd.index].upload) {
        const file = transfer.files[0];
        el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
        for (let i=0;i<60;i++) {
          await new Promise(done=>setTimeout(done,150));
          const proof = uploadRef();
          if (proof?.name === file.name) {
            globalThis.jobpilotResume = {owner:resume,file,ref:proof.ref};
            return true;
          }
        }
        return false;
      }
      el.files = transfer.files;
      if (personio && el.name === 'documents.cv' && isPortal(el))
        globalThis.jobpilotSelectedCv = {owner:el.closest('[role=group]'), file:el.files[0]};
    } else if (typeof answer !== 'string' || !answer.trim()) return false;
    else if (field.kind === 'application-consent') {
      if (answer !== 'Yes' || el !== consent || el.checked || unbound) return false;
      el.click();
      return el.checked;
    } else if (['radio','select','combobox'].includes(field.kind)) {
      if (field.teamLocation && (answer !== 'Europe' || field.value || unbound)) return false;
      const match = field.options.indexOf(answer);
      if (match < 0 || field.options.lastIndexOf(answer) !== match) return false;
      if (field.kind !== 'select') {
        choices[match].click();
        if (field.kind === 'combobox') {
          delete globalThis.jobpilotSearch;
          // Do not mistake the typed search query for a committed option.
          await new Promise(done=>setTimeout(done,75));
          if (el.getAttribute('aria-expanded')==='true' || visible(choices[match])) return false;
          if (document.activeElement===el) el.blur();
        }
        return true;
      }
      el.selectedIndex = choices[match].index;
    } else if (['text', 'tel', 'number', 'email', 'date', 'url', 'textarea'].includes(field.kind)) {
      el.value = answer;
    } else return false;
    for (const type of ['input', 'change', 'blur']) el.dispatchEvent(new Event(type, {bubbles:true}));
    return true;
  }
  if (candidates.length !== 1 || candidates[0].action.kind !== cmd.mode ||
      candidates[0].action.disabled || candidates[0].action.ambiguousNext) return false;
  if (client) {
    // Invoke the site's normal JS handler, with no native fallback. A
    // dispatched SubmitEvent cannot initiate a browser form navigation.
    // The runner independently restricts requests to the bound POST(s).
    if (cmd.mode !== 'submit' || !form.checkValidity()) return false;
    return !form.dispatchEvent(new SubmitEvent('submit',{submitter:candidates[0].el,bubbles:true,cancelable:true}));
  }
  candidates[0].el.click();
  return true;
}
