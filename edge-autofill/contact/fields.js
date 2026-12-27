Warning: truncated output (original token count: 9606)
Total output lines: 419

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
  // Identify the applicant's information by meaning, independent of the job URL.
  function meaning(hint){
    const text=hint.replace(/\b(please|enter|provide|insert|type in|what is|what s|can we have|could you provide|personal|primary|contact details|contact information|legal|user profile|sign up|register|registration|account|application|profilo|inserisci|digite|informe|qual e|seu|suo|tuo|obrigatorio|obligatorio|mandatory|confirm|confirmation|re enter|repeat|again|retype|conferma|confirme|including|include|with|international|format|as on passport)\b/g,' ')
      .replace(/\s+/g,' ').trim();
    const direct=Object.keys(labels).find(k=>labels[k].test(text));
    if(direct)return direct;
    if(/^(?:contact )?(?:e ?mail|emailadresse|courriel|posta elettronica|correo)(?: address| principale| valido| di contatto| para contato)?$/.test(text))return 'email';
    if(/^(?:numero (?:di |de )?)?(?:mobile|cell|cellular|cellulare|contact|telefono|telefone|phone|telephone|tel|whatsapp|mobiltelefon|telefon)(?: phone| telephone| cellulare| mobile| number| no| nr| numero| de contato| para contato| di telefono| di cellulare| di contatto| principal| country code)*$/.test(text))return 'phone';
    if(/^(?:full legal name|first and surname|first name and last name|name and surname|nome e sobrenome|nome e apelido|nombre y apellidos|nom complet|vollstandiger name)$/.test(text))return 'name';
    if(/^(?:given|first|vorname|nome proprio)$/.test(text))return 'firstName';
    if(/^(?:family|last|nachname|apelido|sobrenomes|nom)$/.test(text))return 'lastName';
    if(/\b(?:e ?mail|correo electronico|courriel)\b/.test(text) && !/\b(?:name|phone|address of|domain|other)\b/.test(text))return 'email';
    if(/\b(?:phone|telephone|mobile|cellphone|telefono|telefone|cellulare)\b/.test(text) &&
       !/\b(?:type|device|method|sms|call|plan|model|consent|other|e ?mail|provider|prefix)\b/.test(text))return 'phone';
  }
  const lookup = {name:'name','given-name':'firstName','family-name':'lastName',email:'email',username:'username',tel:'phone'};
  const addressTokens={'street-address':'street','address-line1':'street','address-line2':'addressLine2','address-level2':'city','address-level1':'province','postal-code':'postalCode',country:'country','country-name':'country'};
  const meanings={
    street:/^(?:(?:home|residential|mailing|current|street) )?address(?: (?:line )?1)?$|^(?:street|indirizzo|endereco|direccion)$/,
    addressLine2:/^(?:address (?:line )?2|apartment|unit|complemento)$/,
    city:/^(?:city|town|town city|city town|city of residence|locality|citta|cidade|ciudad|comune)$/,
    province:/^(?:state|region|province|state province|province state|state region|provincia|estado)$/,
    postalCode:/^(?:zip|postal|post|zip postal|postal zip)(?: ?code)?$|^(?:cap|cep|codice postale|codigo postal)$/,
    country:/^(?:country|country of residence|paese|pais|nazione)$/,
    portfolio2:/^(?:(?:second|additional|another|secondary) (?:portfolio|website)(?: link| url)?|(?:portfolio|website)(?: link| url)? (?:2|two))$/,
    portfolio:/^(?:(?:first|primary) (?:portfolio|website)(?: url| link)?|(?:portfolio|website)(?: link| url)? (?:1|one)|website blog or portfolio|portfolio(?: url| link)?|website(?: url)?|personal website|website or portfolio)$/,
    fluentLanguages:/^(?:what languages do you speak fluently|which languages do you speak fluently|fluent languages)$/,
    timezone:/^(?:select (?:the )?)?time ?zone(?: you are in)?$/
  };
  const blank=e=>!e.value.trim() || (e.type==='select-one' && /^(no answer|select|please select|choose an option)$/.test(normalize(e.selectedOptions[0]?.text)));
  const visible = e => e.getClientRects().length && !e.closest('[hidden],[inert],[aria-hidden=true]') &&
    getComputedStyle(e).visibility==='visible' && getComputedStyle(e).opacity!=='0' && e.getBoundingClientRect().right>0;
  const roots=[document];
  for(const root of roots)for(const el of root.querySelectorAll('*'))if(el.shadowRoot)roots.push(el.shadowRoot);
  const inputs = roots.flatMap(root=>[...root.querySelectorAll('input,textarea,select')]).filter(e => visible(e) &&
    !['hidden','submit','button','reset','image'].includes(e.type));
  const uploads={cv:[],letter:[]};
  const cover=/\b(cover ?letter|covering letter|letter of motivation|motivation letter|lettera di presentazione|carta de apresentacao)\b/;
  for(const e of roots.flatMap(root=>[...root.querySelectorAll('input[type=file]')])){
    if(e.matches(':disabled,[aria-disabled=true]')||e.files?.length||e.closest('[inert]'))continue;
    if(e.accept&&!e.accept.split(',').some(t=>['application/pdf','.pdf','*/*','application/*'].includes(t.trim().toLowerCase())))continue;
    const shell=e.closest('fieldset,[role=group],.field,[class*="fieldEntry"],[class*="formField"]')||e.parentElement;
    const solo=shell?.querySelectorAll('input[type=file]').length===1;
    const nearby=solo?shell.querySelector('legend,label,h3,h4,[class*=label i]')?.innerText:'';
    const trigger=solo&&[...shell.querySelectorAll('button,a,[role=button]')].find(t=>visible(t)&&/^(attach|upload|choose|select|browse)\b/.test(normalize(t.innerText)));
    if(!visible(e)&&![...(e.labels||[])].some(visible)&&!trigger)continue;
    const label=normalize([...[...(e.labels||[])].map(l=>l.innerText||l.textContent),e.name,e.id,e.getAttribute('aria-label'),e.getAttribute('data-automation-id'),nearby,trigger?.innerText,
      ...(e.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>e.getRootNode().getElementById(id)?.textContent)].join(' '));
    if(/\b(reference|photo|portfolio|transcript|certificate|passport|diploma)\b/.test(label))continue;
    const resume=/\b(resume|cv|curriculum(?: vitae)?|lebenslauf)\b/.test(label);
    if(cover.test(label)===resume)continue;
    uploads[resume?'cv':'letter'].push({e,key:JSON.stringify([label,e.name,e.id,e.accept])});
  }
  const fileKey=uploads.cv.length===1?uploads.cv[0].key:'';
  const letterKey=uploads.letter.length===1?uploads.letter[0].key:'';
  const portfolios=new Map();
  function semanticFor(e,hints,group,heading){
    if(!['text','url','textarea','select-one','radio','search'].includes(e.type))return;
    const raw=hints.join(' ');
    const title=hints[0]||raw;
    if(/\b(emergency|referee|reference|guardian|friend|spouse|supervisor)\b/.test(normalize(group+' '+heading+' '+raw)))return;
    if(/\b(?:current or previous|current or last|current or most recent|previous|last|most recent) employer\b/.test(title))return 'previousEmployer';
    const work=/\b(?:authorized|authorised|eligible|permitted) to work\b/.test(title);
    const visa=/\b(?:require|need)\b/.test(title)&&/\bsponsorship\b/.test(title)&&/\b(visa|employment|h 1b|work)\b/.test(title);
    if(work||visa){
      const countries=Object.entries({US:/\b(united states|usa|u s(?: a)?|us|h 1b)\b/,IT:/\b(italy|italia)\b/,GB:/\b(uk|u k|united kingdom|britain)\b/,DE:/\bgermany\b/,FR:/\bfrance\b/,CA:/\bcanada\b/,ES:/\bspain\b/}).filter(([,re])=>re.test(title));
      if(countries.length!==1 || work&&visa || /\b(without|not|never|unless|except|don t|or in another)\b/.test(title)||work&&/\bsponsor/.test(title))return 'manualWork';
      const country=countries[0][0];
      return country==='US'?(work?'workUS':'sponsorship'):(work?'authorisation':'sponsorship')+country;
    }
    if(/\b(company|employer|school|business|manager|recruiter|university)\b/.test(normalize(group+' '+raw)))return;
    if(/\b(where are you from|country of residence|current country)\b/.test(title)&&!/\b(phone|birth|citizenship|nationality)\b/.test(title))return 'country';
    if(/\b(preferred (?:first |given )?name|name you go by|chosen name)\b/.test(raw))return 'firstName';
    if(/\b(nearest|closest) (?:metropolitan area|metro|city)\b/.test(raw))return 'metro';
    if(/\b(current working location|current location|where are you (?:currently )?based|location of residence)\b/.test(raw))return 'location';
    if(!['text','url','textarea'].includes(e.type))return;
    if(/\b(linked ?in)\b/.test(raw)&&!/\b(portfolio|website|hear|source)\b/.test(raw))return 'linkedin';
    if(/\b(password|passcode|describe|explain|why|experience with|upload|salary|github|twitter|social media|reference|years|how many|what did|which project)\b/.test(raw))return;
  …4606 tokens truncated…nNames.some(x=>allowed.test(x));
    const exclusion=/\b(?:except|excludes?|excluding|outside of|not (?:available|hiring) in|cannot (?:hire|employ) (?:in|from)|unable to hire (?:in|from)) (?:candidates (?:in|from) )?(italy|italia|europe|eu|emea)\b|\bitaly (?:is )?(?:excluded|not eligible)\b/.test(content);
    const onsite=/\b(?:on site (?:role|position|only|in|required)|onsite (?:role|position|only|in|required)|hybrid (?:role|position|in|only)|in office only|not remote|no remote work|must commute)\b/.test(content);
    const geography=content.replace(/\b(?:us|usa|u s a?)\b/g,'united states');
    const included=/\b(?:italy|italia|europe|eu|emea)\b/.test(geography);
    const restricted=exclusion||onsite||(!included&&/\b(?:(?:united states|canada|north america|uk|united kingdom|germany|france|spain|india|ireland|australia|netherlands) (?:based |candidates |residents )?(?:only|remote)|(?:remote (?:in |within )?|must (?:currently )?(?:live|reside|be based|be located|be) in |authorized to work in |authorised to work in |work from anywhere in )(?:the )?(?:united states|canada|uk|united kingdom|north america))\b/.test(geography));
    const otherLimit=/\b(?:must (?:currently )?(?:live|reside|be based|be located|be) in|only (?:open|available) to (?:candidates |applicants )?(?:based |located )?in|remote within) (?:the )?(?:united states|canada|uk|united kingdom|north america|germany|france|spain|india|ireland|australia|netherlands)\b(?! (?:and |or )?(?:italy|europe|emea))/.test(geography);
    const positive=/\b(?:remote worldwide|worldwide remote|work from anywhere(?! in)|globally remote|remote (?:in |from )?(?:italy|italia)|italy remote|open to (?:candidates in )?italy|hiring worldwide)\b/.test(content)||regionNames.some(r=>/^(italy|it|italia|worldwide)$/.test(r));
    const europe=/\b(?:remote (?:in |from |across )?(?:europe|eu|emea|european union)|(?:europe|eu|emea) remote|(?:based|located|reside|live) in (?:the )?(?:eu|europe|emea))\b/.test(content)||regionNames.some(r=>/^(eu|europe|emea|european union)$/.test(r));
    const eligibility=scopes.includes('limited')?'The offered locations exclude Italy. Italy is missing.':
      limited?'The listed applicant regions do not include Italy.':
      onsite?'On-site or hybrid attendance conflicts with remote only.':restricted||otherLimit?'The posting indicates a location restriction that may exclude Italy.':
      positive?'Italy or worldwide remote work is mentioned. Verify hiring conditions.':
      europe?'Europe or EMEA is mentioned. Italy is not confirmed.':
      scopes.includes('listed')?'Italy or Europe is listed in the form. Hiring eligibility is unconfirmed.':
      'No clear hiring eligibility for Italy found on this page.';
    const restrictedLocation=!!(scopes.includes('limited')||limited||restricted||otherLimit);
    const receipt=[...document.querySelectorAll('h1,h2,[role=status],[role=alert],main p')].some(e=>visible(e)&&/^(?:thank you for applying|thanks for applying|thank you for your application|(?:we have|we ve) received your application|your application (?:was |has been )?(?:successfully )?(?:submitted|received)|application submitted successfully)\b/.test(normalize(e.innerText)));
    const frames=[...document.querySelectorAll('iframe')].filter(e=>visible(e)&&e.getBoundingClientRect().height>160&&!/captcha|advert|youtube|vimeo/i.test(e.title+' '+e.src));
    const frame=frames.length===1&&frames[0].src.startsWith('https://')?frames[0].src:'';
    const files=[...document.querySelectorAll('input[type=file]')].filter(e=>!e.files.length);
    return {frame,frameCount:frames.length,uploadReview:!!files.length&&!fileKey&&!letterKey,posting,eligibility,restrictedLocation,receipt,fileKey,letterKey,fields:records.map(({key,state})=>({key,state})),required:review.filter(e=>e.matches(':invalid')).length,
      listing:[...document.querySelectorAll('a,button')].some(b=>visible(b) && /^apply now$/i.test(b.innerText.trim())),
      questions:questions.map(({title,options,token,semantic})=>({title,options,token,semantic}))};
  }
  for(const q of questions){
    const value=identity?.questions?.find(item=>item.token===q.token)?.answer?.trim();
    const {e,group,options}=q;
    q.state=q.existing?'existing':!value?'missing':'review';
    if(q.existing || !value || !visible(e) || !e.isConnected || location.href!==expectedUrl)continue;
    const eq=t=>t.trim().toLowerCase()===value.toLowerCase();
    if(q.selected){
      const chosen=group[options.findIndex(eq)];
      if(!chosen||options.filter(eq).length!==1||group.some(q.selected)||!visible(chosen))continue;
      chosen.click();q.target=chosen;q.verify=()=>q.selected(chosen);
      continue;
    }
    if(e.type==='radio'){
      const chosen=group[options.findIndex(eq)];
      if(!chosen || options.filter(eq).length!==1 || group.some(r=>r.checked) || !visible(chosen))continue;
      chosen.click();q.target=chosen;q.verify=()=>chosen.checked;
      continue;
    }else{
      if(!blank(e) || e.disabled || e.readOnly || (e.maxLength>0 && value.length>e.maxLength))continue;
      if(['metro','location','city'].includes(q.semantic) && e.matches('input[role=combobox],input[aria-autocomplete],input[aria-controls]')){
        const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
        e.focus();set.call(e,value);
        e.dispatchEvent(new Event('input',{bubbles:true,composed:true}));
        for(let tries=0;tries<16;tries++){
          await new Promise(resolve=>setTimeout(resolve,100));
          if(!e.isConnected||location.href!==expectedUrl)break;
          const root=e.getRootNode();
          const list=root.getElementById(e.getAttribute('aria-controls')||e.getAttribute('aria-owns')||'');
          const boxes=[...root.querySelectorAll('[role=listbox]')].filter(visible);
          const box=list||(boxes.length===1?boxes[0]:null);
          const matches=[...(box?.querySelectorAll('[role=option]')||[])].filter(o=>visible(o)&&!o.matches('[aria-disabled=true],:disabled')&&
            (eq(o.innerText)|| (normalize(o.innerText.split(',')[0])===normalize(value)&&/\b(italy|italia|it)\b/.test(normalize(o.innerText)))));
          if(matches.length!==1)continue;
          if(matches[0].closest('button:not([type=button]),a[href]'))break;
          matches[0].click();
          q.target=e;q.verify=()=>e.getAttribute('aria-expanded')!=='true'&&normalize(e.value).includes(normalize(value));
          break;
        }
        continue;
      }
      const option=e.type==='select-one' ? [...e.options].filter(o=>o.value && !o.disabled && eq(o.text)) : null;
      if(option && option.length!==1)continue;
      const v=option?option[0].value:value;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,v);
      q.target=e;q.verify=()=>e.value===v;
    }
    for(const type of ['input','change'])q.target.dispatchEvent(new Event(type,{bubbles:true,composed:true}));
  }
  const attached=[];
  for(const key of ['cv','letter']){
    const doc=identity?.[key];
    if(!doc)continue;
    const entry=uploads[key].length===1?uploads[key][0]:null;
    const file=entry?.e;
    let pdf;
    if(file && entry.key===doc.key && !file.files.length && file.isConnected &&
      location.href===expectedUrl && !file.disabled && doc.pdf.startsWith('JVBER')){
      try{
        const bytes=Uint8Array.from(atob(doc.pdf),c=>c.charCodeAt(0));
        pdf=new File([bytes],doc.filename,{type:'application/pdf'});
        const transfer=new DataTransfer();
        transfer.items.add(pdf);
        file.files=transfer.files;
        for(const type of ['input','change'])file.dispatchEvent(new Event(type,{bubbles:true,composed:true}));
      }catch{pdf=null;}
    }
    attached.push({file,pdf,key});
  }
  if (identity) await new Promise(resolve=>setTimeout(resolve,attached.length?1500:identity.email ? 850 : 300));
  const fields=records.map(({e,key,state,value})=>{
    if (state==='filled' && (location.href!==expectedUrl || !visible(e) || !e.isConnected || !e.validity.valid || e.getAttribute('aria-invalid')==='true' ||
       (key==='phone' ? e.value.replace(/\D/g,'')!==identity.phone.replace(/\D/g,'') : e.value!==value))) state='review';
    if (state==='existing' && (!e.validity.valid || e.getAttribute('aria-invalid')==='true')) state='review';
    return {key,state};
  });
  for(const q of questions){
    const ok=q.target && q.target.isConnected && visible(q.target) && q.verify() && q.target.validity?.valid!==false &&
      q.target.getAttribute('aria-invalid')!=='true' && location.href===expectedUrl;
    const category=/^work|^sponsorship|^authorisation|^manualWork/.test(q.semantic)?'work':/portfolio/i.test(q.semantic)?'portfolio':/employer/i.test(q.semantic)?'employer':/street|address|postal/i.test(q.semantic)?'address':/location|metro|city|country|province/i.test(q.semantic)?'location':/name|linkedin/i.test(q.semantic)?'identity':/language/i.test(q.semantic)?'language':'other';
    fields.push({category,key:q.semantic==='coverLetter'?'coverLetter':'question',state:ok?'filled':q.state});
  }
  for(const {file,pdf,key} of attached){
    const ok=pdf && file.isConnected && file.files?.[0]?.name===pdf.name && file.files[0].size===pdf.size &&
      !file.closest('[aria-invalid=true]') && !file.parentElement?.querySelector('[role=alert]:not(:empty)') && file.validity.valid && file.getAttribute('aria-invalid')!=='true' && location.href===expectedUrl;
    fields.push({key:key==='cv'?'cv':'coverLetterFile',state:ok?'filled':'review'});
  }
  const groups=new Set();
  const required = review.filter(e=>{
    if(!e.isConnected || !visible(e)) return false;
    if(e.type==='radio' && e.name) {
      if(groups.has(e.name)) return false;
      groups.add(e.name);
      return !inputs.some(other=>other.type==='radio' && other.name===e.name && other.form===e.form && other.checked);
    }
    return e.matches(':invalid') || (e.type==='checkbox' ? !e.checked : !blank(e));
  }).length;
  return {fields,required};
}
