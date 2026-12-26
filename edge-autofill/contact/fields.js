// Serialized by chrome.scripting. Keep helpers inside this isolated function.
async function jobPilotContactScan(identity, expectedUrl, includeQuestions=false) {
  if (location.protocol !== 'https:' || location.href !== expectedUrl || self !== top ||
      location.origin === 'https://gmphub.github.io') return {error:'Choose the employer’s HTTPS form.'};
  const normalize = s => (s || '').replace(/([a-z])([A-Z])/g,'$1 $2').normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ')
    .replace(/\b(required|optional|obrigatorio|obrigatoria|obbligatorio|obbligatoria|applicant|candidate|your|seu|sua)\b/g,' ')
    .replace(/\s+/g,' ').trim();
  const labels = {
    firstName:/^(first ?name|given names?|forename|nome|primeiro nome|prenom|nombre)$/,
    lastName:/^(last ?name|family ?name|surname|cognome|sobrenome|apellidos?|nom de famille)$/,
    name:/^(name|full ?name|legal name|first and last name|first last name|nome completo|nome e cognome|nombre completo)$/,
    username:/^(user ?name|login id|login name|nome utente|nome de usuario|usuario|nombre de usuario)$/,
    email:/^(e ?mail( address| pessoal| de contato)?|indirizzo e ?mail|correo electronico|login e ?mail|e ?mail (or )?user ?name|user ?name (or )?e ?mail|e ?mail address or user ?name|user ?name or e ?mail address)$/,
    phone:/^(primary |contact |mobile |cell |home |personal )?(phone|telephone|tel|mobile|cell|cellphone|telefono|telefone|telemovel|celular|cellulare|telefone celular|telefone movel|telefone de contato|telefono cellulare|numero de contato)( number| no| di contatto| para contato| principal| whatsapp| personale)?$|^(contact number|numero (di |de )?(telefone|telefono|celular|cellulare))$/
  };
  const lookup = {name:'name','given-name':'firstName','family-name':'lastName',email:'email',username:'username',tel:'phone'};
  const visible = e => e.getClientRects().length && !e.closest('[hidden],[inert],[aria-hidden=true]') &&
    getComputedStyle(e).visibility==='visible' && getComputedStyle(e).opacity!=='0' && e.getBoundingClientRect().right>0;
  const inputs = [...document.querySelectorAll('input,textarea,select')].filter(e => visible(e) &&
    !['hidden','submit','button','reset','image'].includes(e.type));
  const candidates = [];
  const review = [];
  const questions=[];
  for (const e of inputs) {
    // Never read a password or one-time code, including for the outstanding count.
    const auto = e.autocomplete.split(' ').pop();
    if (e.type==='password' || ['current-password','new-password','one-time-code'].includes(auto)) continue;
    const group = [e.closest('fieldset')?.querySelector('legend')?.innerText,
      e.closest('[role=group]')?.getAttribute('aria-label'),e.closest('form')?.getAttribute('aria-label')].join(' ');
    const prompt = [...(e.labels || [])].map(l=>l.innerText).join(' ') || e.getAttribute('aria-label') ||
      (e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.innerText).join(' ').trim();
    const hints = [prompt,e.name,e.id,e.placeholder].map(normalize);
    // Group headings can identify an emergency contact even when the input only says Name.
    const heading = e.closest('section,fieldset,[role=group]')?.querySelector('h2,h3,h4,[role=heading]')?.innerText;
    const context = normalize([group,heading,...hints].join(' '));
    const blocked = /\b(reference|referee|emergency|manager|supervisor|employer|company|recruiter|relative|recommendation|school|business|organization|partner|guardian|referencia|emergencia|empresa|azienda|referente|password|search|otp|security|recovery|verification|confirm|alternate|extension|country code|fax|previous|middle|maiden|preferred|recommender)\b/.test(context)
      || e.matches(':disabled,[readonly],[aria-disabled=true]');
    let key;
    if (!blocked && ['text','tel','email'].includes(e.type)) {

      const named = hints.map(h=>Object.keys(labels).find(k=>labels[k].test(h))).filter(Boolean);
      // An email address can be the account username. Visible email labels take
      // precedence over autocomplete=username, even for input type=text.
      const explicit = auto==='username' && (e.type==='email' || named[0]==='email')
        ? 'email' : Object.hasOwn(lookup,auto) ? lookup[auto] : undefined;
      key = named[0] || explicit || (!hints[0] && (e.type==='tel'?'phone':e.type==='email'?'email':undefined));
      if (key==='username' && (e.type==='email' || auto==='email')) key='email';
      const account = e.form?.querySelector('input[type=password]') || /\b(login|sign in)\b/.test(context);
      if (account && (!['email','username'].includes(key) || (!named.length && !explicit))) key=undefined;
      if ((explicit && explicit!==key) || (hints[0] && !labels[key]?.test(hints[0]) && !explicit) ||
          (e.type==='tel' && key!=='phone') || (e.type==='email' && key!=='email') ||
          auto.startsWith('tel-') || e.closest('form')?.querySelector('input[autocomplete="one-time-code"]')) key=undefined;
      if (key==='firstName' && hints[0]==='nome' && !inputs.some(i=>/sobrenome|cognome|last.?name/i.test([i.name,i.id,i.labels?.[0]?.innerText].join(' ')))) key='name';
    }
    if (includeQuestions && !key && !e.matches(':disabled,[readonly],[aria-disabled=true]') &&
        ['text','email','tel','url','textarea','number','date','radio','select-one'].includes(e.type) &&
        !e.form?.querySelector('input[type=password],input[autocomplete="one-time-code"]') &&
        !/\b(password|passcode|otp|security|captcha|verification|consent|signature|agree|certify|search|subscribe|newsletter|reference|emergency|referee|fax|social security|ssn|passport|credit card|cvv)\b/.test(context)){
      const radio=e.type==='radio';
      const title=(radio ? e.closest('fieldset')?.querySelector('legend')?.innerText ||
        e.closest('[role=radiogroup]')?.getAttribute('aria-label') : prompt || e.placeholder || e.name)?.trim().replace(/\s+/g,' ').replace(/\s*\*$/,'');
      if(title && title.length<=500 && !/^(?:yes|no|true|false)$/i.test(title) &&
         !/\b(agree|consent|certify|signature|password|captcha|verification)\b/i.test(title)){
        const group=radio ? inputs.filter(r=>r.type==='radio' && r.name===e.name && r.form===e.form && !r.disabled) : [e];
        if(!radio || (e.name && group[0]===e)){
          const options=radio ? group.map(r=>r.labels?.[0]?.innerText?.trim() || r.getAttribute('aria-label') || r.value) :
            e.type==='select-one' ? [...e.options].filter(o=>!o.disabled && o.value).map(o=>o.text.trim()) : [];
          const token=JSON.stringify([title,e.type,questions.length,options]);
          const existing=radio ? group.some(r=>r.checked) : !!e.value.trim();
          if(!existing || identity?.questions?.some(q=>q.token===token))questions.push({e,group,title,options,token,existing});
        }
      }
    }
    if (key) candidates.push({e,key});
    else if (!e.matches(':disabled') && (e.required || e.getAttribute('aria-required')==='true')) review.push(e);
  }
  const duplicates = k => candidates.filter(x=>x.key===k).length>1;
  const records = [];
  for (const {e,key} of candidates) {
    const value=key==='username' ? (identity?.username || identity?.email) : identity?.[key];
    let state = e.value.trim() ? 'existing' : duplicates(key) ? 'ambiguous' : !identity ? 'available'
      : !value ? 'missing' : e.maxLength>0 && value.length>e.maxLength ? 'review' : 'filled';
    if (state==='filled') {
      if (!e.isConnected || !visible(e) || e.matches(':disabled,[readonly]') || location.href!==expectedUrl) state='review';
      else {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);
        e.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
        e.dispatchEvent(new Event('change',{bubbles:true}));
      }
    }
    records.push({e,key,state,value});
  }
  if(includeQuestions && !identity){
    return {fields:records.map(({key,state})=>({key,state})),required:review.filter(e=>e.matches(':invalid')).length,
      listing:[...document.querySelectorAll('a,button')].some(b=>visible(b) && /^apply now$/i.test(b.innerText.trim())),
      questions:questions.map(({title,options,token})=>({title,options,token}))};
  }
  for(const q of questions){
    const value=identity?.questions?.find(item=>item.token===q.token)?.answer?.trim();
    const {e,group,options}=q;
    q.state=q.existing?'existing':!value?'missing':'review';
    if(q.existing || !value || !visible(e) || !e.isConnected || location.href!==expectedUrl)continue;
    const eq=t=>t.trim().toLowerCase()===value.toLowerCase();
    if(e.type==='radio'){
      const chosen=group[options.findIndex(eq)];
      if(!chosen || options.filter(eq).length!==1 || group.some(r=>r.checked) || !visible(chosen))continue;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'checked').set.call(chosen,true);
      q.target=chosen;q.verify=()=>chosen.checked;
    }else{
      if(e.value.trim() || e.disabled || e.readOnly || (e.maxLength>0 && value.length>e.maxLength))continue;
      const option=e.type==='select-one' ? [...e.options].filter(o=>o.value && !o.disabled && eq(o.text)) : null;
      if(option && option.length!==1)continue;
      const v=option?option[0].value:value;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,v);
      q.target=e;q.verify=()=>e.value===v;
    }
    for(const type of ['input','change'])q.target.dispatchEvent(new Event(type,{bubbles:true,composed:true}));
  }
  if (identity) await new Promise(resolve=>setTimeout(resolve,identity.email ? 850 : 300));
  const fields=records.map(({e,key,state,value})=>{
    if (state==='filled' && (location.href!==expectedUrl || !visible(e) || !e.isConnected || !e.validity.valid || e.getAttribute('aria-invalid')==='true' ||
       (key==='phone' ? e.value.replace(/\D/g,'')!==identity.phone.replace(/\D/g,'') : e.value!==value))) state='review';
    if (state==='existing' && (!e.validity.valid || e.getAttribute('aria-invalid')==='true')) state='review';
    return {key,state};
  });
  for(const q of questions){
    const ok=q.target && q.target.isConnected && visible(q.target) && q.verify() && q.target.validity.valid &&
      q.target.getAttribute('aria-invalid')!=='true' && location.href===expectedUrl;
    fields.push({key:'question',state:ok?'filled':q.state});
  }
  const groups=new Set();
  const required = review.filter(e=>{
    if(!e.isConnected || !visible(e)) return false;
    if(e.type==='radio' && e.name) {
      if(groups.has(e.name)) return false;
      groups.add(e.name);
      return !inputs.some(other=>other.type==='radio' && other.name===e.name && other.form===e.form && other.checked);
    }
    return e.matches(':invalid') || (e.type==='checkbox' ? !e.checked : !e.value.trim());
  }).length;
  return {fields,required};
}
