/**
 * Extra in-page pass for the application runner: select elements and radio
 * groups. It only picks an option when the user supplied an explicit answer
 * (answers JSON); otherwise it reports the question and its options so the
 * runner can list what still needs a human decision.
 *
 * Matching scores mirror runner/match.mts; the answer keys are tokenised here
 * in Node and passed to the page as data so the page only does the scoring.
 */
import { BINARY_ANSWER, buildMatchers, EXACT_QUESTION, QUESTION_MARKS } from './match.mts';

export interface ExtrasPayload {
  /** Question label (or a distinctive part of it) → answer text or option value. */
  answers: Record<string, string>;
  /** Reviewed cover letter for a single required, empty letter textarea. */
  coverLetter?: string;
  profileDefaults?: { country?: string; timezone?: string; timezoneShort?: string; offsetMinutes?: number };
}

export function buildExtrasScript(payload: ExtrasPayload): string {
  const matchers = JSON.stringify(buildMatchers(payload.answers ?? {}));
  return `(function(matchers,coverLetter,profileDefaults){
var norm=function(t){return (t||'').toLowerCase().replace(/\\s+/g,' ').trim();};
var exactQuestion=${EXACT_QUESTION},binaryAnswer=${BINARY_ANSWER},marks=${QUESTION_MARKS};
var strict=function(label,answer){return exactQuestion.test(label)||binaryAnswer.test(norm(answer));};
var questionText=function(node){
  if(!node)return '';
  var clone=node.cloneNode(true);
  clone.querySelectorAll('select,textarea,input,button').forEach(function(control){control.remove();});
  return (clone.textContent||'').trim();
};
var toks=function(t){return Array.from(new Set(norm(t).replace(/[^a-z0-9à-ÿ]+/g,' ').split(' ').filter(function(x){return x.length>2;}))); };
var visible=function(el){return !!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);};
var setValue=function(el,value){var proto=el.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;var s=Object.getOwnPropertyDescriptor(proto,'value');if(s&&s.set)s.set.call(el,value);else el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('blur',{bubbles:true}));};
var directLabels=function(el){
var direct=[el.getAttribute('aria-label')||''].concat(Array.from(el.labels||[]).map(questionText));
var ids=(el.getAttribute('aria-labelledby')||'').split(/\\s+/).filter(Boolean);
if(ids.length)direct.push(ids.map(function(id){return questionText(document.getElementById(id));}).join(' '));
return Array.from(new Set(direct.map(norm).filter(Boolean)));
};
var labelFor=function(el){
var group=el.closest('fieldset,[role=radiogroup]'),legend=group&&group.querySelector('legend');
if(el.type==='radio'&&legend)return questionText(legend);
var questions=directLabels(el);
if(questions.length)return questions.join(' ');
var parts=[];
if(el.getAttribute&&el.getAttribute('aria-label'))parts.push(el.getAttribute('aria-label'));
if(el.id){try{var l=document.querySelector('label[for="'+CSS.escape(el.id)+'"]');if(l)parts.push(l.textContent);}catch(e){}}
var wrap=el.closest?el.closest('label'):null;if(wrap)parts.push(wrap.textContent);
var fieldset=el.closest?el.closest('fieldset'):null;if(fieldset){var lg=fieldset.querySelector('legend');if(lg)parts.push(lg.textContent);}
var box=el.closest?el.closest('[data-testid]'):null;if(box)parts.push(box.getAttribute('data-testid')||'');
var sib=el.previousElementSibling;if(sib)parts.push(sib.textContent||'');
var parent=el.parentElement;if(parent){var lab=parent.querySelector('label,legend,.label,.field-label');if(lab)parts.push(lab.textContent||'');}
if(el.name)parts.push(el.name);
return parts.join(' ').replace(/\\s+/g,' ').trim();
};
var scoreLabel=function(label,m){var n=norm(label);if(!n||!m.key)return 0;if(n===m.key)return 10;
if(strict(n,m.answer)||exactQuestion.test(m.key))return n.replace(marks,'')===m.key.replace(marks,'')?10:0;
if(/^(?:name|email|phone|location|linkedin|portfolio)$/.test(m.key))return 0;if(!m.tokens.length)return 0;var lt=toks(label);if(m.tokens.every(function(t){return lt.indexOf(t)>=0;}))return 6;var hits=m.tokens.filter(function(t){return lt.indexOf(t)>=0;}).length;var ratio=hits/m.tokens.length;return ratio>=0.6?1+ratio*3:0;};
var findAnswer=function(label){var best=null,bestScore=0;matchers.forEach(function(m){var s=scoreLabel(label,m);if(s>bestScore){best=m;bestScore=s;}else if(s&&s===bestScore&&best&&best.answer!==m.answer)best=null;});return best?best.answer:null;};
var cleanOpt=function(t){return norm(t).replace(/[^a-z0-9à-ÿ]+/g,' ').replace(/\\s+/g,' ').trim();};
var scoreOption=function(option,answer){var o=cleanOpt(option),a=cleanOpt(answer);if(!o||!a)return 0;if(o===a)return 10;var pre=function(lo,sh){return lo.indexOf(sh)===0&&(lo.length===sh.length||lo.charAt(sh.length)===' ');};if(pre(o,a)||pre(a,o))return 6;if((' '+o+' ').indexOf(' '+a+' ')>=0||(' '+a+' ').indexOf(' '+o+' ')>=0)return 4;var at=toks(a);if(!at.length)return 0;var ot=toks(o);var hits=at.filter(function(t){return ot.indexOf(t)>=0;}).length;var ratio=hits/at.length;return ratio>=0.75?1+ratio*3:0;};
var profileAnswer=function(label,opts){
var words=norm(label).replace(/[^a-z0-9 ]+/g,' ').replace(/\\s+/g,' ').trim().split(' ');
if(words.length%2===0&&words.slice(0,words.length/2).join(' ')===words.slice(words.length/2).join(' '))words=words.slice(0,words.length/2);
var l=words.join(' ');
if(/^(country|country of residence|current country)$/.test(l)&&profileDefaults.country){
  var country=norm(profileDefaults.country);var found=opts.filter(function(o){return norm(o.textContent)===country||norm(o.value)===country;});return found.length===1?found[0]:null;
}
if(!/^(timezone|time zone|your timezone|your time zone)$/.test(l)||!profileDefaults.timezone)return null;
var exact=opts.filter(function(o){return norm(o.textContent)===norm(profileDefaults.timezone)||norm(o.value)===norm(profileDefaults.timezone);});if(exact.length===1)return exact[0];
if(profileDefaults.timezoneShort){var short=profileDefaults.timezoneShort.toLowerCase();var named=opts.filter(function(o){return (norm(o.textContent)+' '+norm(o.value)).split(/[^a-z]+/).indexOf(short)>=0;});if(named.length===1)return named[0];}
if(typeof profileDefaults.offsetMinutes!=='number')return null;
var offset=opts.filter(function(o){var m=/(?:UTC|GMT)\\s*([+-])\\s*(\\d{1,2})(?::(\\d{2}))?/i.exec(o.textContent||'');if(!m)return false;return (m[1]==='-'?-1:1)*(Number(m[2])*60+Number(m[3]||0))===profileDefaults.offsetMinutes;});return offset.length===1?offset[0]:null;
};
var report={filled:[],unanswered:[]};
var selects=[].slice.call(document.querySelectorAll('select'));
for(var si=0;si<selects.length;si++){var sel=selects[si];if(sel.disabled)continue;
var opts=[].slice.call(sel.options).filter(function(o){return o.value&&!o.disabled;});
if(!opts.length)continue;
var label=labelFor(sel);var answer=findAnswer(label);
if(sel.value && !/^(select|choose)/i.test((sel.selectedOptions[0]&&sel.selectedOptions[0].textContent||'').trim()))continue;
var defaultTarget=answer==null?profileAnswer(label,opts):null;
if(defaultTarget){var defaultSetter=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value').set;defaultSetter.call(sel,defaultTarget.value);sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));report.filled.push({type:'select',label:label.slice(0,120),value:(defaultTarget.textContent||'').trim()});continue;}
if(answer==null){report.unanswered.push({type:'select',label:label.slice(0,120),options:opts.slice(0,10).map(function(o){return (o.textContent||'').trim();})});continue;}
var target=null,targetScore=0;
opts.forEach(function(o){var s=strict(label,answer)?(norm(o.textContent)===norm(answer)?10:0):scoreOption((o.textContent||'')+' '+o.value,answer);if(s>targetScore){target=o;targetScore=s;}else if(s&&s===targetScore)target=null;});
if(target&&opts.filter(function(o){return o.value===target.value;}).length!==1)target=null;
if(!target){report.unanswered.push({type:'select',label:label.slice(0,120),options:opts.slice(0,10).map(function(o){return (o.textContent||'').trim();}),note:'no option matches "'+answer+'"'});continue;}
var setter=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value').set;
setter.call(sel,target.value);sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));
report.filled.push({type:'select',label:label.slice(0,120),value:(target.textContent||'').trim()});}
var radios=[].slice.call(document.querySelectorAll('input[type=radio]'));
var groups={};
radios.forEach(function(r){if(r.disabled)return;var key=r.name||labelFor(r);(groups[key]=groups[key]||[]).push(r);});
Object.keys(groups).forEach(function(key){var group=groups[key];if(group.some(function(r){return r.checked;}))return;
var label=labelFor(group[0])||key;
var entries=group.map(function(r){var text=questionText(r.labels&&r.labels[0])||r.getAttribute('aria-label')||'';return {radio:r,text:text.trim()};});
var opts=entries.map(function(e){return e.text;}).filter(Boolean);
var answer=findAnswer(label);
if(answer==null){report.unanswered.push({type:'radio',label:label.slice(0,120),options:opts.slice(0,10)});return;}
var best=null,bestScore=0;
entries.forEach(function(e){var s=strict(label,answer)?(norm(e.text)===norm(answer)?10:0):scoreOption(e.text+' '+e.radio.value,answer);if(s>bestScore){best=e;bestScore=s;}else if(s&&s===bestScore)best=null;});
if(!best){report.unanswered.push({type:'radio',label:label.slice(0,120),options:opts.slice(0,10),note:'no option matches "'+answer+'"'});return;}
best.radio.click();best.radio.checked=true;best.radio.dispatchEvent(new Event('change',{bubbles:true}));
report.filled.push({type:'radio',label:label.slice(0,120),value:best.text||best.radio.value});});
// Do not use fuzzy question matches or a neighbouring label to select a document field.
var mentionsLetter=/\\b(?:cover ?letter|motivation letter|letter of motivation|lettera di presentazione)\\b/i;
var exactLetter=/^(?:please )?(?:enter |paste |provide )?(?:your )?(?:cover ?letter|motivation letter|letter of motivation|lettera di presentazione)\\s*[:*]?\\s*(?:\\(required\\)|required|\\*)?$/i;
var letterFields=Array.from(document.querySelectorAll('textarea')).filter(function(el){
  if(!visible(el)||el.matches(':disabled,[readonly],[aria-disabled=true],[aria-readonly=true]')||el.closest('[hidden],[inert],[aria-hidden=true]'))return false;
  if(el.checkVisibility&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
  var labels=directLabels(el);
  if(!labels.length||!labels.every(function(label){return exactLetter.test(label);}))return false;
  var help=(el.getAttribute('aria-describedby')||'').split(/\\s+/).map(function(id){return questionText(document.getElementById(id));}).join(' ');
  if(el.getAttribute('aria-required')==='false'||/\\b(?:optional|not required|own words|no ai|ai.generated)\\b/i.test([el.placeholder,el.title,help].join(' ')))return false;
  return el.required||el.getAttribute('aria-required')==='true'||labels.some(function(label){return /\\*|\\brequired\\b/.test(label);});
});
var letterArea=letterFields.length===1?letterFields[0]:null;
// Free-text questions (motivation, tool use, ...) are filled only from explicit answers,
// only when empty, and only for plain text inputs/textareas.
var texts=[].slice.call(document.querySelectorAll('input[type="text"], input[type="number"], input:not([type]), textarea')).filter(function(el){return !el.disabled&&!el.readOnly&&visible(el);});
texts.forEach(function(el){
var label=labelFor(el);
if(mentionsLetter.test(label)&&el!==letterArea)return;
var answer=findAnswer(label);
if(answer==null||((el.value||'').trim()&&!(el.type==='number'&&el.value==='0')))return;
setValue(el,answer);
report.filled.push({type:el.tagName==='TEXTAREA'?'textarea':'text',label:label.slice(0,120),value:answer.slice(0,60)+(answer.length>60?'…':'')});
});
report.coverLetter='none';
if(coverLetter){
if(letterArea&&!letterArea.value&&letterArea.isConnected&&
   (letterArea.maxLength<0||coverLetter.length<=letterArea.maxLength)&&coverLetter.length>=letterArea.minLength){
setValue(letterArea,coverLetter);
report.coverLetter=letterArea.value===coverLetter?'filled':'not-retained';
} else report.coverLetter='no-textarea';
}
window.__jobpilotExtrasReport=report;
})(${matchers},${JSON.stringify(payload.coverLetter ?? '')},${JSON.stringify(payload.profileDefaults ?? {})});`;
}
