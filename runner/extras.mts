/**
 * Extra in-page pass for the application runner: select elements and radio
 * groups. It only picks an option when the user supplied an explicit answer
 * (answers JSON); otherwise it reports the question and its options so the
 * runner can list what still needs a human decision.
 */
export interface ExtrasPayload {
  /** Question label (or a distinctive part of it) → answer text or option value. */
  answers: Record<string, string>;
}

export function buildExtrasScript(payload: ExtrasPayload): string {
  const answers = JSON.stringify(payload.answers ?? {});
  return `(function(answers){
var norm=function(t){return (t||'').toLowerCase().replace(/\\s+/g,' ').trim();};
var labelFor=function(el){
var parts=[];
if(el.getAttribute&&el.getAttribute('aria-label'))parts.push(el.getAttribute('aria-label'));
if(el.id){try{var l=document.querySelector('label[for="'+CSS.escape(el.id)+'"]');if(l)parts.push(l.textContent);}catch(e){}}
var wrap=el.closest?el.closest('label'):null;if(wrap)parts.push(wrap.textContent);
var fieldset=el.closest?el.closest('fieldset'):null;if(fieldset){var lg=fieldset.querySelector('legend');if(lg)parts.push(lg.textContent);}
var box=el.closest?el.closest('[data-testid]'):null;if(box)parts.push(box.getAttribute('data-testid')||'');
if(el.name)parts.push(el.name);
return parts.join(' ').replace(/\\s+/g,' ').trim();
};
var findAnswer=function(label){var n=norm(label);for(var key in answers){var k=norm(key);if(!k)continue;if(n===k||n.indexOf(k)>=0)return answers[key];}return null;};
var report={filled:[],unanswered:[]};
var selects=[].slice.call(document.querySelectorAll('select'));
for(var si=0;si<selects.length;si++){var sel=selects[si];if(sel.disabled)continue;
var opts=[].slice.call(sel.options).filter(function(o){return o.value&&!o.disabled;}).map(function(o){return (o.textContent||'').trim();});
if(!opts.length)continue;var label=labelFor(sel);var answer=findAnswer(label);
if(answer==null){report.unanswered.push({type:'select',label:label.slice(0,120),options:opts.slice(0,10)});continue;}
var target=[].slice.call(sel.options).find(function(o){return norm(o.textContent)===norm(answer)||norm(o.value)===norm(answer)||norm(o.textContent).indexOf(norm(answer))>=0;});
if(!target){report.unanswered.push({type:'select',label:label.slice(0,120),options:opts.slice(0,10),note:'no option matches "'+answer+'"'});continue;}
var setter=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value').set;
setter.call(sel,target.value);sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));
report.filled.push({type:'select',label:label.slice(0,120),value:target.textContent.trim()});}
var radios=[].slice.call(document.querySelectorAll('input[type=radio]'));
var groups={};
radios.forEach(function(r){if(r.disabled)return;var key=r.name||labelFor(r);(groups[key]=groups[key]||[]).push(r);});
Object.keys(groups).forEach(function(key){var group=groups[key];if(group.some(function(r){return r.checked;}))return;
var label=labelFor(group[0])||key;
var opts=[].slice.call(new Set(group.map(function(r){try{var l=document.querySelector('label[for="'+CSS.escape(r.id)+'"]');return (l?l.textContent:r.value).trim();}catch(e){return r.value;}}).filter(Boolean)));
var answer=findAnswer(label);
if(answer==null){report.unanswered.push({type:'radio',label:label.slice(0,120),options:opts.slice(0,10)});return;}
var target=group.find(function(r){try{var l=document.querySelector('label[for="'+CSS.escape(r.id)+'"]');var text=(l?l.textContent:r.value);return norm(text)===norm(answer)||norm(r.value)===norm(answer)||norm(text).indexOf(norm(answer))>=0;}catch(e){return norm(r.value)===norm(answer);}});
if(!target){report.unanswered.push({type:'radio',label:label.slice(0,120),options:opts.slice(0,10),note:'no option matches "'+answer+'"'});return;}
target.click();target.checked=true;target.dispatchEvent(new Event('change',{bubbles:true}));
report.filled.push({type:'radio',label:label.slice(0,120),value:target.value});});
window.__jobpilotExtrasReport=report;
console.log('JobPilot extras report',JSON.stringify(report));
})(${answers});`;
}
