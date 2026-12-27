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
  const embedded=[...document.querySelectorAll('iframe')].filter(e=>visible(e)&&e.getBoundingClientRect().height>160&&!/captcha|advert|youtube|vimeo/i.test(e.title+' '+e.src));
  const child=embedded.length===1?embedded[0].contentDocument:null;
  if(child && child.location.origin===location.origin && ![...document.querySelectorAll('input,textarea,select')].some(visible) &&
     child.querySelector('input[type=email],input[autocomplete=email],input[name*=email i]') && child.querySelector('input[type=file],input[autocomplete=given-name],input[name*=first i],textarea')){
    roots.push(child);
  }
  const embeddedUrl=roots.length>1?child.URL:'';
  if(identity && embeddedUrl!==(identity.embeddedUrl||''))return {error:'Application frame changed. Review again.'};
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
    if(/^(?:what is (?:the )?notice period|notice period|when (?:can|could) you start|availability to start|how soon can you start)$/.test(title))return 'availability';
    const work=/\b(?:authorized|authorised|eligible|permitted) to work\b/.test(title);
    const visa=/\b(?:require|need)\b/.test(title)&&/\bsponsorship\b/.test(title);
    if(work||visa){
      const countries=Object.entries({US:/\b(united states|usa|u s(?: a)?|in (?:the )?us|us (?:work|visa|employment|employer|sponsorship)|h 1b)\b/,IT:/\b(italy|italia)\b/,GB:/\b(uk|u k|united kingdom|britain)\b/,DE:/\bgermany\b/,FR:/\bfrance\b/,CA:/\bcanada\b/,ES:/\bspain\b/}).filter(([,re])=>re.test(title));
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
    const link=/\b(portfolios?|portafolio|web ?site|sito web|site pessoal|work samples?|examples of (?:work|projects)|personal site|online collection)\b/;
    if(!link.test(raw) && !(link.test(normalize(group))&&/\b(url|link)\b/.test(raw)))return;
    if(/\b(?:two|both|multiple|all) (?:links|urls|websites|portfolios)|\bportfolio (?:links|urls)\b/.test(title)&&e.type==='textarea')return 'bothPortfolios';
    const scope=e.form||e.getRootNode(),used=portfolios.get(scope)||new Set();
    portfolios.set(scope,used);
    const second=/\b(secondary|additional|another|second|2nd)\b|\b(?:portfolio|website|url|link) ?2\b/.test(raw);
    const primary=/\b(primary|first|1st)\b|\b(?:portfolio|website|url|link) ?1\b/.test(raw);
    const key=second?'portfolio2':primary||!used.has('portfolio')?'portfolio':'portfolio2';
    if(used.has(key))return 'unusedLink';
    used.add(key);
    return key;
  }
  const candidates = [];
  const review = [];
  const questions=[];
  for (const e of inputs) {
    // Never read a password or one-time code, including for the outstanding count.
    const auto = e.autocomplete.split(' ').pop();
    if (e.type==='password' || ['current-password','new-password','one-time-code'].includes(auto)) continue;
    const group = [e.closest('fieldset')?.querySelector('legend')?.innerText,
      e.closest('[role=group]')?.getAttribute('aria-label'),e.closest('form')?.getAttribute('aria-label')].join(' ');
    const labelText=node=>{
      if(!node?.querySelector('select,textarea'))return node?.innerText || node?.textContent || '';
      const copy=node.cloneNode(true);
      for(const field of copy.querySelectorAll('select,textarea'))field.remove();
      return copy.textContent;
    };
    const labelled=(e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>labelText(e.getRootNode().getElementById(id))).join(' ').trim();
    const before=e.previousElementSibling;
    const adjacent=before?.matches('label:not([for]),span,strong,.label') && !before.querySelector('input,textarea,select') ? before.innerText : '';
    let prompt = [...(e.labels || [])].map(labelText).join(' ').trim() || e.getAttribute('aria-label') || labelled || adjacent;
    const owner=e.closest('fieldset,[role=group],[role=radiogroup],.field,[class*="fieldEntry"],[class*="formField"]');
    const controlTitle=owner?.querySelector('legend,[class*=label i],label,h3,h4')?.innerText;
    const radioTitle=e.closest('fieldset')?.querySelector('legend')?.innerText || e.closest('[role=radiogroup]')?.getAttribute('aria-label') || controlTitle;
    if(e.type==='radio'&&radioTitle)prompt=radioTitle;
    if(!prompt||/^(start typing|type here|select|search)$/.test(normalize(prompt)))prompt=controlTitle||prompt;
    const help=(e.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean).map(id=>e.getRootNode().getElementById(id)?.textContent).join(' ');
    const hints = [prompt,e.name,e.id,e.placeholder,e.title,e.getAttribute('data-automation-id'),e.getAttribute('data-testid'),help,owner?.querySelector('small,[class*=description i]')?.innerText].map(normalize);
    const heading = e.closest('section,fieldset,[role=group]')?.querySelector('h2,h3,h4,[role=heading]')?.innerText;
    const context = normalize([group,heading,...hints].join(' '));
    const excluded=/\b(references?|referees?|emergency|manager|supervisor|employer|company|recruiter|relative|recommendation|school|business|organization|partner|guardian|referencias?|emergencia|empresa|azienda|referente|password|search|otp|security|recovery|verification|alternate|extension|fax|previous|middle|maiden|preferred|recommender|parent|spouse|other person|friend|bank|credit card|passport number|subscribe|newsletter|consent|signature|captcha|device type|phone type|phone prefix)\b/.test(context);
    const blocked=excluded || e.matches(':disabled,[readonly],[aria-disabled=true]') ||
      /^(?:telephone |phone |mobile )?(?:country code|dial code|area code|prefix|extension)$/.test(hints[0]) ||
      /\b(?:country code|dial code|area code|prefix)\b/.test(hints.slice(1,3).join(' ')) ||
      auto.startsWith('tel-') || e.form?.querySelector('input[autocomplete="one-time-code"]');
    const known=semanticFor(e,hints,group,heading);
    let key;
    if (!known && !blocked && ['text','tel','email'].includes(e.type)) {
      const named=hints.map(meaning).filter(Boolean);
      const explicit=Object.hasOwn(lookup,auto)?lookup[auto]:undefined;
      const kind=e.type==='email'?'email':e.type==='tel'?'phone':undefined;
      key=named[0] || explicit || kind;
      if ((key==='username' && (kind==='email'||explicit==='email')) || (explicit==='username' && kind==='email'))key='email';
      if (kind && kind!==key || explicit && explicit!==key && !(explicit==='username' && key==='email'))key=undefined;
      const login=/\b(log ?in|sign ?in)\b/.test(normalize(group));
      const passwordForm=e.form?.querySelector('input[type=password]');
      if(login && !['email','username'].includes(key))key=undefined;
      if(passwordForm && !named.length && (!explicit || !['email','username'].includes(key)))key=undefined;
      if(key==='firstName' && hints[0]==='nome' && !inputs.some(i=>/sobrenome|cognome|last.?name/i.test([i.name,i.id,i.labels?.[0]?.innerText].join(' '))))key='name';
    }
    if (includeQuestions && !key && !e.matches(':disabled,[readonly],[aria-disabled=true]') &&
        (['text','email','tel','url','textarea','number','date','radio','select-one'].includes(e.type)||(known&&e.type==='search')) &&
        !e.form?.querySelector('input[type=password],input[autocomplete="one-time-code"]') &&
        !/\b(password|passcode|otp|security|captcha|verification|consent|signature|agree|certify|search|subscribe|newsletter|reference|emergency|referee|fax|social security|ssn|passport|credit card|cvv)\b/.test(context)){
      const radio=e.type==='radio';
      const letter=['textarea','text'].includes(e.type) && hints.some(h=>/\b(?:cover ?(?:ing )?letter|motivation(?:al)? letter|letter of (?:interest|motivation)|lettera di presentazione|carta de apresentacao|carta de presentacion)\b/.test(h)) &&
        !/\b(?:url|link|file name|signature|upload only|references?|referee)\b/.test(context);
      const semantic=letter?'coverLetter':known?known:blocked || radio || !['text','number','textarea','url','select-one'].includes(e.type) ? undefined :
        (Object.hasOwn(addressTokens,auto)?addressTokens[auto]:undefined) ||
        [hints[3],...hints].map(h=>Object.keys(meanings).find(k=>meanings[k].test(h))).find(Boolean);
      const title=(letter?'Cover letter':radio ? radioTitle : (known&&prompt) || (semantic && e.placeholder) || prompt || e.placeholder || e.name || semantic)?.trim().replace(/\s+/g,' ').replace(/\s*\*$/,'');
      if(title && title.length<=500 && !/^(?:yes|no|true|false)$/i.test(title) &&
         !/\b(agree|consent|certify|signature|password|captcha|verification)\b/i.test(title)){
        const group=radio ? inputs.filter(r=>r.type==='radio' && r.name===e.name && r.form===e.form && !r.disabled) : [e];
        if(!radio || (e.name && group[0]===e)){
          const options=radio ? group.map(r=>r.labels?.[0]?.innerText?.trim() || r.getAttribute('aria-label') || r.value) :
            e.type==='select-one' ? [...e.options].filter(o=>!o.disabled && o.value).map(o=>o.text.trim()) : [];
          const token=JSON.stringify([title,e.type,questions.length,options]);
          const existing=radio ? group.some(r=>r.checked) : !blank(e);
          if(!existing || identity?.questions?.some(q=>q.token===token))questions.push({e,group,semantic,title,options,token,existing});
        }
      }
    }
    if (key) candidates.push({e,key,repeat:/\b(confirm|confirmation|re enter|repeat|again|retype|conferma|confirme)\b/.test(hints.join(' '))});
    else if (!e.matches(':disabled') && (e.required || e.getAttribute('aria-required')==='true')) review.push(e);
  }
  // Custom choice groups use accessible option names, never the submit action.
  if(includeQuestions)for(const root of roots){
    const groups=new Set();
    for(const choice of root.querySelectorAll('button[type=button],[role=radio]')){
      if(!visible(choice)||choice.matches(':disabled,[aria-disabled=true],input,a,button:not([type=button])'))continue;
      const owner=choice.closest('[role=radiogroup],fieldset,.field,[class*="fieldEntry"],[class*="formField"],[role=group]');
      if(!owner || groups.has(owner)||owner.querySelector('input[type=radio],input[type=password],input[type=checkbox],select'))continue;
      groups.add(owner);
      const text=owner.getAttribute('aria-label')||root.getElementById(owner.getAttribute('aria-labelledby')||'')?.innerText||
        owner.querySelector('legend,label,[class*=label i],h3,h4')?.innerText;
      const title=text?.trim().replace(/\s*\*$/,'');
      if(!title || title.length>500 || /\b(consent|agree|references?|signature|certify|password|captcha|submit|apply)\b/.test(normalize(title)))continue;
      const buttons=[...owner.querySelectorAll('button[type=button],[role=radio]')].filter(o=>visible(o)&&!o.matches(':disabled,[aria-disabled=true],input,a,button:not([type=button])'));
      const options=buttons.map(b=>b.innerText.trim()||b.getAttribute('aria-label')||'');
      if(buttons.length<2||options.some(v=>!v||/^(submit|apply|continue|next|save|cancel|back|upload|attach|remove|delete|add)\b/i.test(v)))continue;
      const semantic=semanticFor({type:'radio'},[normalize(title)],'','');
      const choicePrompt=/\b(relocat\w*|familiar|first hear|hear about|worked at|worked for|gender|transgender|sexual orientation|ethnicity|veteran status|disability status)\b/.test(normalize(title));
      if(!semantic&&!/\b(where are you from|country of residence|current location)\b/.test(normalize(title))&&!choicePrompt&&!buttons.every(b=>b.matches('[role=radio]'))&&!options.every(v=>/^(yes|no)$/i.test(v)))continue;
      const selected=b=>b.matches('[aria-pressed=true],[aria-checked=true],[data-state=checked],[data-selected=true]')||/(?:^|[_ -])selected(?:$|[_ -])/i.test(b.className);
      if(buttons.some(selected))continue;
      const token=JSON.stringify([title,'choices',questions.length,options]);
      questions.push({title,options,semantic,token,e:buttons[0],group:buttons,selected});
    }
  }
  // Some surveys use independent checkboxes. Only offer the explicit decline choice.
  if(includeQuestions)for(const e of inputs){
    if(e.type!=='checkbox'||e.disabled||!visible(e))continue;
    const label=e.labels?.[0]?.innerText?.trim()||e.getAttribute('aria-label')||'';
    if(!/^i (don t|do not) wish to answer$/.test(normalize(label)))continue;
    const owner=e.closest('fieldset,[role=group],.field,[class*="fieldEntry"],[class*="formField"]');
    const title=owner?.querySelector('legend,[class*=label i],label,h3,h4')?.innerText?.trim()||'';
    if(!/\b(gender|transgender|sexual orientation|ethnicity|veteran status|disability status)\b/.test(normalize(title)) || owner.querySelector('input:checked') || owner.querySelectorAll('input[type=checkbox]').length<2)continue;
    const token=JSON.stringify([title,'decline',questions.length,label]);
    questions.push({title,token,e,options:[label],group:[e],selected:()=>!!owner.querySelector('input:checked')});
  }
  const duplicates = (k,e) => candidates.filter(x=>x.key===k && x.e.form===e.form && !x.repeat).length>1;
  const records = [];
  for (const {e,key,repeat} of candidates) {
    const value=key==='username' ? (identity?.username || identity?.email) : identity?.[key];
    let state = e.value.trim() ? 'existing' : duplicates(key,e) ? 'ambiguous' : !identity ? 'available'
      : !value ? 'missing' : e.maxLength>0 && value.length>e.maxLength ? 'review' : 'filled';
    if (state==='filled' && repeat && candidates.some(x=>x.key===key && x.e.form===e.form && !x.repeat && x.e.value.trim() && x.e.value.trim()!==value))state='review';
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
    // Inspect vacancy text and offered locations, never the entered answers.
    let posting;
    let regions=[];
    {
      const listings=[];
      for(const script of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0,20)){
        if(script.textContent.length>500000)continue;
        try{
          const obj=JSON.parse(script.textContent);
          for(const j of [obj].flat().flatMap(v=>v?.['@graph']||v)){
            if([j?.['@type']].flat().includes('JobPosting') && typeof j.description==='string')listings.push(j);
          }
        }catch{}
      }
      if(listings.length===1){
        const j=listings[0];
        regions=[j.applicantLocationRequirements].flat().map(x=>typeof x==='string'?x:x?.name).filter(x=>typeof x==='string');
        posting={title:String(j.title||'').slice(0,140),company:String(j.hiringOrganization?.name||'').slice(0,100),
          description:j.description.slice(0,18000).replace(/<[^>]*>/g,' ')};
      }else if(!listings.length){
        const source=[...document.querySelectorAll('[itemprop="description"],[class*="job-description" i],[id*="job-description" i],article,main,[role=main]')].filter(visible);
        const area=source.find(e=>e.matches('[itemprop="description"],[class*="job-description" i],[id*="job-description" i]'))||source.find(e=>e.matches('article'))||source[0]||document.body;
        const copy=area.cloneNode(true);
        for(const n of copy.querySelectorAll('form,button,nav,footer,aside,label,script,style,noscript,input,textarea,select,[contenteditable],[hidden],[aria-hidden=true]'))n.remove();
        posting={title:document.querySelector('h1')?.innerText?.trim().slice(0,140),description:copy.textContent.replace(/\s+/g,' ').trim().slice(0,15000)};
      }
    }
    const locationPrompt=t=>/\b(where are you from|where (?:do you live|are you (?:currently )?(?:located|based))|current (?:working )?location|current country|country (?:of )?(?:residence|you live in)|country are you (?:currently )?(?:based|located|living) in|location of residence|country region)\b/.test(t)||/^(country|location|residence|work location|select country)$/.test(t);
    const scopes=[];
    function checkOptions(title,values){
      const prompt=normalize(title);
      if(!locationPrompt(prompt)||/\b(phone|dial|code|citizenship|nationality|sponsorship|authorization|birth|relocate|office|school|employer|passport)\b/.test(prompt))return;
      const opts=values.map(normalize).filter(x=>x&&!/^(select|choose|please select|select an option|choose an option|start typing|select country|select a country|no answer)$/.test(x));
      if(!opts.length)return;
      if(opts.some(x=>/^(?:italy|italia|it|ita|europe|eu|emea|european union|italy it|it italy)$/.test(x))){scopes.push('listed');return;}
      if(opts.some(x=>/\b(?:other|elsewhere|more|anywhere|worldwide|outside|international|global|rest of|not listed|prefer|none)\b/.test(x)))return;
      const countries=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames(['en'],{type:'region'}):null;
      const valid=new Set(['us','usa','u s','u s a','united states of america','united states','canada','mexico','uk','united kingdom','germany','france','spain','australia','india','north america','ireland','brazil','netherlands','portugal','switzerland','austria','poland']);
      if(countries)for(const id of ['US','CA','GB','MX','DE','FR','ES','BR','AR','AU','NZ','SE','FI','DK','CH','IE','NO','NL','BE','IN','PL','PT','AT','CZ','RO','CN','JP','ZA','IL','UA','SG','KR','PH','PK','AE','GR','HU','CL','CO','TR','PE','LU','BG','HR','EE','LV','LT']){
        valid.add(id.toLowerCase());valid.add(normalize(countries.of(id)));
      }
      if(opts.every(x=>valid.has(x)||valid.has(x.replace(/ (?:us|usa|ca|1)$/,''))))scopes.push('limited');
    }
    for(const e of inputs.filter(e=>e.tagName==='SELECT'&&!e.disabled&&visible(e))){
      const wrap=e.closest('[role=group],fieldset,.field,[class*="fieldEntry"],[class*="formField"]');
      const title=[...(e.labels||[])].map(l=>{const c=l.cloneNode(true);c.querySelectorAll('select').forEach(n=>n.remove());return c.textContent;}).join(' ')||e.getAttribute('aria-label')||
        (e.getAttribute('aria-labelledby')||'').split(' ').map(id=>e.getRootNode().getElementById(id)?.innerText).join(' ').trim()||
        wrap?.querySelector('legend,label,[class*=label i]')?.innerText||e.name||e.id;
      checkOptions(title,[...e.options].filter(o=>!o.disabled&&o.value).map(o=>o.text));
    }
    for(const root of roots)for(const box of root.querySelectorAll('[role=listbox],[role=combobox]')){
      if(!visible(box)||box.hasAttribute('aria-busy')&&box.getAttribute('aria-busy')==='true')continue;
      const title=box.getAttribute('aria-label')||[...(box.labels||[])].map(l=>l.innerText).join(' ')||
        (box.getAttribute('aria-labelledby')||'').split(' ').map(id=>root.getElementById(id)?.innerText).join(' ').trim()||
        box.closest('fieldset,.field,[class*="fieldEntry"]')?.querySelector('label,legend')?.innerText;
      const list=root.getElementById(box.getAttribute('aria-controls')||'')||box;
      const items=[...list.querySelectorAll('[role=option]')].filter(o=>visible(o)&&o.getAttribute('aria-disabled')!=='true');
      if(!box.matches('input:not([readonly])')&&items.length>=2&&items.every(o=>!o.hasAttribute('aria-setsize')||Number(o.getAttribute('aria-setsize'))===items.length))checkOptions(title,items.map(o=>o.innerText));
    }
    for(const q of questions)if(q.options.length)checkOptions(q.title,q.options);
    const content=normalize([posting?.title,posting?.description,...[...document.querySelectorAll('[itemprop=jobLocation],header [class*=location i],main [class*=jobLocation i]')].filter(visible).map(e=>e.innerText)].join(' ')).replace(/\bu s(?: a)?\b/g,'us');
    const regionNames=regions.map(x=>normalize(x).replace(/\bu s(?: a)?\b/g,'us'));
    const allowed=/\b(italy|italia|europe|european union|emea|worldwide|global|eu|it|ita|eea)\b/;
    const limited=regionNames.length>0&&!regionNames.some(x=>allowed.test(x));
    const exclusion=/\b(?:except|excludes?|excluding|outside of|not (?:available|hiring) in|cannot (?:hire|employ) (?:in|from)|unable to hire (?:in|from)) (?:candidates (?:in|from) )?(italy|italia|europe|eu|emea)\b|\bitaly (?:is )?(?:excluded|not eligible|not supported|not available|ineligible)\b/.test(content);
    const onsite=/\b(?:on site (?:role|position|only|in|required)|onsite (?:role|position|only|in|required)|hybrid (?:role|position|in|only)|in office only|not remote|no remote work|must commute)\b/.test(content.replace(/\b(?:no|not|without|never) (?:mandatory |regular |any )?(?:hybrid|on site|onsite|in office)\b/g,''));
    const geography=content.replace(/\b(?:us|usa|u s a?)\b/g,'united states');
    const included=/\b(?:italy|italia|europe|eu|emea)\b/.test(geography);
    const locked=/\b(?:united states|canada|north america|uk|united kingdom|france|germany|spain|india|ireland|australia|netherlands) (?:based |candidates |residents )?only\b|\b(?:must be |must have (?:the )?)?(?:authori[sz]ed|right|permission) to work in (?:the )?(?:united states|canada|uk|united kingdom|france|germany|spain|india|ireland|australia|netherlands)\b(?! (?:and |or )?(?:italy|europe|emea))/.test(geography);
    const restricted=locked||exclusion||onsite||(!included&&/\b(?:(?:united states|canada|north america|uk|united kingdom|germany|france|spain|india|ireland|australia|netherlands) (?:based |candidates |residents )?(?:only|remote)|(?:remote (?:in |within )?|must (?:currently )?(?:live|reside|be based|be located|be) in |authorized to work in |authorised to work in |work from anywhere in )(?:the )?(?:united states|canada|uk|united kingdom|north america))\b/.test(geography));
    const otherLimit=/\b(?:must (?:currently )?(?:live|reside|be based|be located|be) in|only (?:open|available) to (?:candidates |applicants )?(?:based |located )?in|remote within) (?:the )?(?:united states|canada|uk|united kingdom|north america|germany|france|spain|india|ireland|australia|netherlands)\b(?! (?:and |or )?(?:italy|europe|emea))/.test(geography);
    const positive=/\b(?:remote worldwide|worldwide remote|work from anywhere(?! in)|globally remote|remote (?:in |from |for )?(?:italy|italia)|italy remote|open to (?:candidates in )?italy|hiring worldwide)\b/.test(content)||regionNames.some(r=>/^(italy|it|italia|worldwide)$/.test(r));
    const europe=/\bwork from anywhere in (?:the )?(?:eu|europe|european union|emea)\b/.test(content)||/\b(?:remote (?:anywhere )?(?:in |from |across )?(?:the )?(?:(?:us|usa|canada|uk|germany|france|or|and) )*(?:europe|eu|emea|european union)|(?:europe|eu|emea) remote|(?:based|located|reside|live) in (?:the )?(?:eu|europe|emea))\b/.test(content)||regionNames.some(r=>/^(eu|europe|emea|european union)$/.test(r));
    const eligibility=scopes.includes('limited')?'The offered locations exclude Italy. Italy is missing.':
      limited?'The listed applicant regions do not include Italy.':
      onsite?'On-site or hybrid attendance conflicts with remote only.':restricted||otherLimit?'The posting indicates a location restriction that may exclude Italy.':
      positive?'Italy or worldwide remote work is mentioned. Verify hiring conditions.':
      europe?'Europe or EMEA is mentioned. Italy is not confirmed.':
      scopes.includes('listed')?'Italy or Europe is listed in the form. Hiring eligibility is unconfirmed.':
      'No clear hiring eligibility for Italy found on this page.';
    const restrictedLocation=!!(scopes.includes('limited')||limited||restricted||otherLimit);
    const receipt=[...document.querySelectorAll('h1,h2,[role=status],[role=alert],main p')].some(e=>visible(e)&&/^(?:grazie per (?:la tua |la sua |aver inviato la )?candidatura|candidatura (?:inviata|ricevuta|enviada|recebida)|obrigad[oa] (?:por se candidatar|pela sua candidatura)|thank you for applying|thanks for applying|thank you for your application|(?:we have|we ve) received your application|your application (?:was |has been )?(?:successfully )?(?:submitted|received)|application submitted successfully)\b/.test(normalize(e.innerText)));
    const frames=[...document.querySelectorAll('iframe')].filter(e=>visible(e)&&e.getBoundingClientRect().height>160&&!/captcha|advert|youtube|vimeo/i.test(e.title+' '+e.src));
    const frame=frames.length===1&&frames[0].src.startsWith('https://')?frames[0].src:'';
    const files=[...document.querySelectorAll('input[type=file]')].filter(e=>!e.files.length);
    return {embeddedUrl,frame:embeddedUrl?"":frame,frameCount:embeddedUrl?0:frames.length,uploadReview:!!files.length&&!fileKey&&!letterKey,posting,eligibility,restrictedLocation,receipt,fileKey,letterKey,fields:records.map(({key,state})=>({key,state})),required:review.filter(e=>e.matches(':invalid')).length,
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
