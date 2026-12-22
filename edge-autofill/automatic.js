(() => {
  if (globalThis.__jpAutomatic === chrome.runtime.id) return;
  globalThis.__jpAutomatic = chrome.runtime.id;
  const aquent = location.hostname === 'talent.aquent.com';
  const aquentForm = () => aquent && !!document.querySelector('#first-name') &&
    !!document.querySelector('#last-name') && !!document.querySelector('#resume-file[type=file]');
  const ashby = location.hostname === 'jobs.ashbyhq.com';
  const first = location.hostname === 'careers.firstam.com';
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type==='jobpilot.auto.status' && sender.id===chrome.runtime.id && !sender.tab) {
      schedule();
      const report={ready:!!profile,attached:!!attached,error:lastError};
      if (aquent && profile && sender.url === chrome.runtime.getURL('popup.html')) {
        report.fields = [...document.querySelectorAll(control)]
          .filter(e=>e.getClientRects().length && !e.disabled && !['password','hidden','file','submit','button'].includes(e.type))
          .map(e=>({label:title(e),value:answer(e,profile.fields)}))
          .filter(item=>typeof item.value==='string' && item.value);
      }
      reply(report);
    }
    return false;
  });
  const touched = new WeakSet(), attempts = new WeakMap(), advanced = new WeakMap();
  const request = file => chrome.runtime.sendMessage({type:'jobpilot.autofill',file,application:aquentForm()});
  const norm = s => (s || '').toLowerCase().replace(/\s*\(?required\)?\s*[:*]?\s*$/,'').replace(/:\s*$/,'').replace(/[_*✱-]/g,' ').replace(/\s+/g,' ').trim();
  const control = 'input,select,textarea,[contenteditable=true][role=textbox]';
  for (const type of ['input','change']) document.addEventListener(type, event => {
    if (event.isTrusted && event.target.matches?.(control)) touched.add(event.target);
  },true);
  const title = e => norm([...(e.labels || [])].map(l=>l.innerText).join(' ') ||
    e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(' ').map(id=>document.getElementById(id)?.innerText).join(' ').trim() ||
    e.placeholder || e.name || e.id);
  // Ashby renders location controls without an associated label. Only use
  // an exact location prompt in the same field container, never citizenship.
  function locationField(e) {
    if (aquent && /^(home location|enter your street, city, or postal code)$/.test(title(e))) return 'city';
    if (!ashby || e.getAttribute('role') !== 'combobox') return '';
    const container=e.parentElement?.parentElement;
    if (!container || container.querySelectorAll('input[role=combobox]').length !== 1) return '';
    const question=norm(container.innerText.split('\n')[0]);
    if (question === 'location' || question === 'current location') return 'city';
    if (question === 'what is your work location') return 'workLocation';
    if (question === 'select your country of employment') return 'employmentCountry';
    return '';
  }
  function selectLocation(e,fields) {
    const field=locationField(e);
    const value=field && fields[field];
    if (!value || touched.has(e) || e.disabled || e.readOnly || !e.getClientRects().length) return;
    if (e.value && !attempts.has(e)) return;
    if (!e.value && !attempts.has(e)) {
      if (document.activeElement?.matches('input,textarea,[contenteditable=true]')) return;
      e.focus({preventScroll:true});
      apply(e,value);
      schedule();
      return;
    }
    if (document.activeElement !== e || norm(e.value)!==norm(value) || attempts.get(e)!==1) return;
    const list=document.getElementById(e.getAttribute('aria-controls')) ||
      e.parentElement?.parentElement?.querySelector('[role=listbox]');
    if (aquent) {
      const choices=[...document.querySelectorAll('[role=option],.pac-item,mat-option')].filter(o=>{
        if (!o.getClientRects().length || o.getAttribute('aria-disabled')==='true') return false;
        const text=norm(o.innerText.replace(/\n/g,', '));
        return text.startsWith(norm(value)) && (text===norm(value) ||
          (fields.country && text.endsWith(norm(fields.country))) ||
          (fields.country==='Italy' && /(?:italia|, it)$/.test(text)));
      });
      if (choices.length===1) { attempts.set(e,2); choices[0].click(); }
      return;
    }
    if (!list) return;
    const options=[...list.querySelectorAll('[role=option]')].filter(o=>{
      if (!o.getClientRects().length || o.getAttribute('aria-disabled')==='true') return false;
      const parts=o.innerText.split(',').map(norm);
      return parts[0]===norm(value) && (parts.length===1 ||
        (['city','workLocation'].includes(field) && fields.country && parts.at(-1)===norm(fields.country)));
    });
    if (options.length===1) {
      attempts.set(e,2);
      options[0].click();
      // A selected Ashby combobox can retain focus and block the next one.
      if (document.activeElement===e && !touched.has(e)) e.blur();
      schedule();
    }
  }
  // Ashby presents binary answers as paired buttons next to a hidden checkbox.
  // Never infer legal answers from location, a default checkbox, or a nearby label.
  function fillAshbyChoices(fields) {
    for (const group of document.querySelectorAll('.ashby-application-form-input-yesno[role=group]')) {
      if (!group.getClientRects().length || group.closest('[hidden],[inert],[aria-hidden=true]') || attempts.has(group)) continue;
      const label=group.closest('.ashby-application-form-field-entry')?.querySelector('.ashby-application-form-question-title');
      const question=norm(label?.innerText);
      const value=fields.exact?.[question];
      if (!['Yes','No'].includes(value)) continue;
      const choices=[...group.querySelectorAll('button[type=button][data-option]')];
      if (choices.length!==2 || choices.some(o=>o.disabled || o.getAttribute('aria-pressed')!=='false')) continue;
      const choice=choices.find(o=>o.dataset.option===norm(value) && norm(o.innerText)===norm(value));
      if (!choice || !choice.getClientRects().length || getComputedStyle(choice).visibility!=='visible') continue;
      attempts.set(group,1);
      choice.click();
    }
  }
  function answer(e,f) {
    if (aquent && !aquentForm() && /\/start\/?$/.test(location.pathname)) {
      if (e.id==='email-input' && title(e)==='email or username') return f.email;
      return;
    }
    if (aquent) {
      const field=title(e);
      if (field==='professional profile url') return f.linkedin;
      if (field==='website, vimeo, behance etc') return f.portfolio;
      if (/^(home location|enter your street, city, or postal code)$/.test(field)) return f.city;
    }
    if (first) {
      const byId = {
        applicantSource:new URL(location.href).searchParams.get('utm_source')==='linkedin'?'LinkedIn':f.source,
        haveYouEverWorkedForAnyOfTheFirstAmericanFamilyOfCompaniesPhenom:f.priorEmployee,
        country:f.country, 'cntryFields.firstName':f.firstName, 'cntryFields.lastName':f.lastName,
        'cntryFields.addressLine1':f.street, 'cntryFields.postalCode':f.postalCode,
        'cntryFields.city':f.city,'cntryFields.region':f.province, email:f.email,
        deviceType:f.device, 'phoneWidget.countryPhoneCode':f.dial,
        'phoneWidget.phoneNumber':f.nationalPhone, emailAgreement:f.emailConsent
      };
      if (Object.hasOwn(byId,e.id)) return byId[e.id];
    }
    const label=e.type==='radio'?norm(e.closest('fieldset')?.querySelector('legend')?.innerText):title(e);
    if (!label || label.length>480) return;
    if (f.emailConsent && /\be ?mail\b/.test(label) &&
        /communicat|opportunit|updates|notifications|alerts|job|recruit|contact/.test(label) &&
        !/sms|phone|mobile|text message|terms|privacy|certify|third party|unsubscr|opt out|do not|not wish|decline/.test(label)) {
      if(e.type==='checkbox') return true;
      if((e.tagName==='SELECT' || e.type==='radio') && /consent|agree|receive|subscribe|contact/.test(label)) return 'Yes';
    }
    if (f.exact && Object.hasOwn(f.exact,label)) return f.exact[label];
    if (/sponsor|work permit|right to work|authori[sz]|immigration|legally|visa|citizen|resident status|race|ethnic|gender|orientation|veteran|disabilit|military|age requirement|birth|consent|agree|certify|salary|compensation|signature|referral|\breferred\b|employer name|reference|emergency|colleague/.test(label)) return;
    if (/\b(?:have you (?:ever |previously )?(?:worked (?:for|at)|been employed by)|are you (?:a |an )?(?:former|previous) employee)\b/.test(label) &&
        !/industry|sector|how long|years|experience with|clients?|contractors?|other compan|any compan/.test(label)) return f.priorEmployee;
    if (/\b(?:do you know (?:anyone|anybody|someone|any employee)|do you have (?:any )?(?:friends|relatives|family members) (?:who )?(?:work|employed))\b/.test(label)) return f.personalConnection;
    const field = [
      [/^(?:full name|name|your name|candidate name|legal name)$/, 'name'],
      [/^(?:first name|given name|given name\(s\)|firstname|preferred first name)$/, 'firstName'],
      [/^(?:last name|family name|surname|lastname)$/, 'lastName'],
      [/^(?:e ?mail|email address|your email|contact email)$/, 'email'],
      [/^(?:phone|mobile|phone number|mobile number|contact number)$/, 'phone'],
      [/^(?:country|country of residence|current country|residence country)$/, 'country'],
      [/^(?:street|street address|street or place name|address line 1|address 1|home address)$/, 'street'],
      [/^(?:postal code|postcode|zip|zip code|zip or postal code)$/, 'postalCode'],
      [/^(?:province|state or province|region)$/, 'province'],
      [/^(?:city|city of residence|location \(city\))$/, 'city'],
      [/^(?:location|current location|where are you based\??)$/, 'location'],
      [/^github(?: profile)?(?: url| link)?$/, 'github'],
      [/^(?:twitter|twitter \/ x|x)(?: profile)?(?: url| link)?$/, 'twitter'],
      [/^tell us about your experience working in an async and\/or remote environment\./, 'remoteExperience'],
      [/^have you made any open source contributions in the past that you['’]d like to share with us\?$/, 'openSource'],
      [/^linkedin(?: profile)?(?: url| link)?$/, 'linkedin'],
      [/^please provide relevant work samples you[’']d like to share with the hiring team$/, 'portfolio'],
      [/^(?:portfolio|website|personal website|portfolio website)(?: url| link)?$/, 'portfolio'],
      [/^(?:university|school|school or university|institution)$/, 'school'],
      [/^(?:degree|degree type|highest level of education)$/, 'degree'],
      [/^(?:major|field of study)$/, 'major'],
      [/^(?:professional summary|tell us about yourself|about yourself|summary)\b/, 'summary'],
      [/why (?:do you want|are you interested|would you like)|what interests you/, 'motivation'],
      [/\bai tools|artificial intelligence|ai assisted/, 'ai'],
      [/what tools|which tools|software do you use/, 'tools'],
      [/describe your (?:relevant )?experience|learning design experience|instructional design experience/, 'experience'],
      [/^(?:cover letter|letter of motivation)$/, 'letter']
    ].find(([re])=>re.test(label));
    if (field) return f[field[1]];
  }
  function apply(e,value) {
    if (!value || touched.has(e) || (attempts.get(e)||0)>=4 || e.disabled || e.readOnly || !e.getClientRects().length ||
        e.closest('[hidden],[inert],[aria-hidden=true]') || getComputedStyle(e).visibility!=='visible') return;
    if (e.type==='radio'){
      const group=[...document.querySelectorAll('input[type=radio]')].filter(o=>o.name===e.name && o.form===e.form);
      if (e.name && !group.some(o=>o.checked || touched.has(o)) && group.length===2 &&
          ['Yes','No'].includes(value) && group.some(o=>title(o)==='yes') && group.some(o=>title(o)==='no') && title(e)===norm(value)) {attempts.set(e,(attempts.get(e)||0)+1);e.click();}
      return;
    }
    if (e.type==='checkbox'){
      if (value===true && !e.checked && /e ?mail/.test(title(e))) {
        attempts.set(e,(attempts.get(e)||0)+1); e.click();
      }
      return;
    }
    if (e instanceof HTMLSelectElement) {
      const choice=[...e.options].filter(o=>!o.disabled && norm(o.text)===norm(value));
      if (choice.length!==1 || choice[0].selected) return;
      const defaultUS=first && ['country','phoneWidget.countryPhoneCode'].includes(e.id) && /United States of America/.test(e.selectedOptions[0]?.text || '');
      if (e.value && !defaultUS && !/^(?:please select|select|choose)/i.test(e.selectedOptions[0]?.text || '')) return;
      value=choice[0].value;
    } else {
      if (!['text','email','tel','url','textarea','number'].includes(e.type) && !e.isContentEditable) return;
      if ((e.value || e.innerText || '').trim() || (e.maxLength>0 && value.length>e.maxLength)) return;
    }
    attempts.set(e,(attempts.get(e)||0)+1);
    if (first) e.focus({preventScroll:true});
    if (e.isContentEditable) e.textContent=value;
    else {
      const proto=e instanceof HTMLSelectElement?HTMLSelectElement.prototype:e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(e,value);
    }
    e.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:value}));
    if(first && e.tagName!=='SELECT') e.dispatchEvent(new KeyboardEvent('keyup',{key:value.slice(-1),bubbles:true}));
    e.dispatchEvent(new Event('change',{bubbles:true}));
    if(first) e.blur();
    if (first || e.tagName==='SELECT') {schedule();return true;}
  }
  let attached=false, profile, running=false, timer, key='', lastAttempt=0, lastError='';
  async function attach(e,hash) {
    const pdf=await request(true).catch(()=>null);
    if (!pdf?.ok || !e.isConnected || e.files.length || touched.has(e) || document.hidden) return;
    const bytes=Uint8Array.from(atob(pdf.data),c=>c.charCodeAt(0));
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if (digest!==hash || !e.isConnected || e.files.length) return;
    const transfer=new DataTransfer();
    transfer.items.add(new File([bytes],'Resume.pdf',{type:'application/pdf'}));
    attached=Date.now();
    e.files=transfer.files;
    for(const type of ['input','change']) e.dispatchEvent(new Event(type,{bubbles:true}));
  }
  let retries=0;
  function retryProfile() {
    if (retries>=3) return;
    const previous=key;
    setTimeout(()=>{if (previous===key && !profile) schedule();},3100 * ++retries);
  }
  async function fill() {
    if (running || document.hidden || !chrome.runtime?.id) return;
    const url=new URL(location.href);
    if (aquent && !/^\/quick-apply\/\d+\/(?:start|submit)\/?$/.test(url.pathname)) return;
    const current=first?url.searchParams.get('jobSeqNo'):url.pathname+(aquentForm()?'#application':'');
    if (!current || (first && url.pathname!=='/apply')) return;
    if (key!==current) {key=current;retries=0;profile=null;attached=false;lastAttempt=0;lastError='';}
    const controls=[...document.querySelectorAll(control)];
    if (!controls.length) return;
    // Do not depend on Phenom's internal job-description marker: it is absent on
    // some live First American application variants. The exact hostname, /apply path
    // and jobSeqNo are already validated by the extension worker.
    running=true;
    try {
      if (!profile) {
        if (Date.now()-lastAttempt<3000) return;
        lastAttempt=Date.now();
        const data=await request(false).catch(()=>null);
        if (location.href!==url.href) {lastAttempt=0;schedule();return;}
        if (!data?.ok) { lastError=data?.error || 'profile-request-failed'; retryProfile();return; }
        profile=data;
        lastError='';
      }
      if (document.hidden) return;
      if (aquentForm() && !profile.fields.firstName) { schedule(); return; }
      if (ashby) fillAshbyChoices(profile.fields);
      const files=controls.filter(e=>e.type==='file' && !e.disabled);
      const resume=files.filter(e=>/resume|résumé|curriculum vitae|\bcv\b/i.test([title(e),e.name,e.id].join(' ')) && !/cover|letter/i.test(title(e)));
      if (aquent && files.length===1 && !resume.length && document.body.innerText.includes('Upload new resume here')) resume.push(files[0]);
      if (first && files.length===1 && !files[0].id && !files[0].name && document.getElementById('email') &&
          document.body.innerText.includes('Upload Resume') && !resume.length) resume.push(files[0]);
      if ((!aquent || aquentForm() || url.pathname.endsWith('/submit')) && !attached && resume.length===1 && (first || aquent || document.querySelector('form, [name=email], [type=email]')) && !resume[0].files.length && !document.body.innerText.includes('Resume.pdf')) {
        await attach(resume[0],profile.hash);
        if (attached) { schedule(); return; }
      }
      // Phenom replaces fields while processing a resume and switching countries.
      // Let each dependent control mount before setting the next value.
      if(first && attached && Date.now()-attached<3200){schedule();return;}
      if(first) {
        for(const id of ['country','phoneWidget.countryPhoneCode','applicantSource','haveYouEverWorkedForAnyOfTheFirstAmericanFamilyOfCompaniesPhenom','deviceType','cntryFields.region']){
          const select=document.getElementById(id);
          if(select && apply(select,answer(select,profile.fields)))return;
        }
      }
      for (const e of controls) {
        if (!e.isConnected || ['hidden','file','password','submit','button','reset'].includes(e.type)) continue;
        if ((aquent && locationField(e)) || (ashby && e.getAttribute('role')==='combobox')) {
          selectLocation(e,profile.fields);
          continue;
        }
        if(apply(e,answer(e,profile.fields)) && first) return;
      }

      // First American uses a multi-step Phenom form. Advance only through a clearly
      // labelled Next/Continue control after all visible required fields in this step
      // are valid. Never activate a final Submit/Apply control.
      if (first) {
        const nextButtons = [...document.querySelectorAll('button,[role=button],input[type=button],input[type=submit]')]
          .filter(e => e.getClientRects().length && getComputedStyle(e).visibility === 'visible')
          .filter(e => /^(?:next|continue|next step|continue application)$/i.test(norm(e.innerText || e.value || e.getAttribute('aria-label'))));
        if (nextButtons.length === 1) {
          const next = nextButtons[0];
          const form = next.closest('form') || document.querySelector('form');
          const invalid = form ? [...form.querySelectorAll(':invalid')].filter(e =>
            e.getClientRects().length && !e.disabled && !e.closest('[hidden],[inert],[aria-hidden=true]')
          ) : [];
          const required = form ? [...form.querySelectorAll('[required],[aria-required=true]')].filter(e =>
            e.getClientRects().length && !e.disabled && !e.closest('[hidden],[inert],[aria-hidden=true]')
          ) : [];
          const unresolved = required.filter(e => {
            if (e.type === 'checkbox' || e.type === 'radio') return !e.checked;
            return !(e.value || e.innerText || '').trim();
          });
          // Include every visible control in the step, not only required controls.
          // Some Phenom pages have optional-only steps and still require an explicit Next.
          const fingerprint = [...(form ? form.querySelectorAll('input:not([type=hidden]):not([type=submit]),select,textarea,[contenteditable=true]') : [])]
            .filter(e => e.getClientRects().length && !e.disabled)
            .map(e => `${e.name || e.id || e.getAttribute('aria-label') || e.tagName}=${e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value || e.innerText || ''}`).join('|');
          if (form && invalid.length === 0 && unresolved.length === 0 &&
              advanced.get(next) !== (fingerprint || '__optional-step__')) {
            const stepFingerprint = fingerprint || '__optional-step__';
            advanced.set(next, stepFingerprint);
            next.click();
            setTimeout(schedule, 900);
            return;
          }
        }
      }
    } catch (error) { lastError=String(error?.message || error || 'autofill-failed'); /* Leave the form usable if the host is offline. */ }
    finally { running=false; }
  }
  function schedule(){
    if (timer) return;
    timer=setTimeout(()=>{timer=0;void fill();},350);
  }
  new MutationObserver(schedule).observe(document.documentElement,{subtree:true,childList:true});
  for(const name of ['pageshow','focus','popstate','visibilitychange']) window.addEventListener(name,schedule);
  schedule();
})();
