/**
 * Custom widgets pass for the runner: comboboxes (react-select-style
 * role="combobox" / aria-haspopup=listbox) and date inputs. It only picks a
 * widget value when an explicit answer exists; everything else is reported.
 *
 * Runs as one async page script per frame: the page context has timers, so it
 * can wait for a dropdown to open and then click the best matching option.
 */
import { buildMatchers } from './match.mts';

export interface WidgetsPayload {
  answers: Record<string, string>;
}

/** ISO date for an unambiguous answer, else null (ambiguous dates are never guessed). */
export function toIsoDate(answer: string): string | null {
  const text = (answer || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
  if (!match) return null;
  const first = Number(match[1]);
  const second = Number(match[2]);
  const year = match[3];
  if (first > 12 && second <= 12) return `${year}-${String(second).padStart(2, '0')}-${String(first).padStart(2, '0')}`;
  if (second > 12 && first <= 12) return `${year}-${String(first).padStart(2, '0')}-${String(second).padStart(2, '0')}`;
  return null; // day/month ambiguous: ask for YYYY-MM-DD instead of guessing
}

export function buildWidgetsScript(payload: WidgetsPayload): string {
  const matchers = JSON.stringify(buildMatchers(payload.answers ?? {}));
  return `(function(matchers){
var norm=function(t){return (t||'').toLowerCase().replace(/\\s+/g,' ').trim();};
var toks=function(t){return [].slice.call(new Set(norm(t).replace(/[^a-z0-9à-ÿ]+/g,' ').split(' ').filter(function(x){return x.length>2;})));};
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
var scoreLabel=function(label,m){var n=norm(label);if(!n||!m.key)return 0;if(n===m.key)return 10;if(n.indexOf(m.key)>=0)return 6;if(!m.tokens.length)return 0;var lt=toks(label);var hits=m.tokens.filter(function(t){return lt.indexOf(t)>=0;}).length;var ratio=hits/m.tokens.length;return ratio>=0.6?1+ratio*3:0;};
var findAnswer=function(label){var best=null,bestScore=0;matchers.forEach(function(m){var s=scoreLabel(label,m);if(s>bestScore){best=m;bestScore=s;}});return best?best.answer:null;};
var scoreOption=function(option,answer){var o=norm(option),a=norm(answer);if(!o||!a)return 0;if(o===a)return 10;if(o.indexOf(a)===0||a.indexOf(o)===0)return 6;if(o.indexOf(a)>=0||a.indexOf(o)>=0)return 4;var at=toks(a);if(!at.length)return 0;var ot=toks(o);var hits=at.filter(function(t){return ot.indexOf(t)>=0;}).length;var ratio=hits/at.length;return ratio>=0.75?1+ratio*3:0;};
var visible=function(el){return !!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);};
var setValue=function(el,value){var proto=el.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:el.tagName==='SELECT'?window.HTMLSelectElement.prototype:window.HTMLInputElement.prototype;var s=Object.getOwnPropertyDescriptor(proto,'value');if(s&&s.set)s.set.call(el,value);else el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
var toIso=function(answer){var t=norm(answer);if(/^\\d{4}-\\d{2}-\\d{2}$/.test(t))return t;var m=t.match(/^(\\d{1,2})[\\/.\\-](\\d{1,2})[\\/.\\-](\\d{4})$/);if(!m)return null;var a=Number(m[1]),b=Number(m[2]),y=m[3];if(a>12&&b<=12)return y+'-'+String(b).padStart(2,'0')+'-'+String(a).padStart(2,'0');if(b>12&&a<=12)return y+'-'+String(a).padStart(2,'0')+'-'+String(b).padStart(2,'0');return null;};
var report={filled:[],unanswered:[]};
var candidates=[].slice.call(document.querySelectorAll('[role="combobox"], input[aria-haspopup="listbox"], input[list], input[type="date"]')).filter(function(el){return !el.disabled&&visible(el);});
return (async function(){
for(var ci=0;ci<candidates.length;ci++){
var el=candidates[ci];var label=labelFor(el);var answer=findAnswer(label);
var isDate=el.getAttribute('type')==='date';
if(!answer){report.unanswered.push({kind:isDate?'date':'combobox',label:label.slice(0,120)});continue;}
if(isDate){var iso=toIso(answer);if(!iso){report.unanswered.push({kind:'date',label:label.slice(0,120),note:'ambiguous date; use YYYY-MM-DD'});continue;}setValue(el,iso);report.filled.push({kind:'date',label:label.slice(0,120),value:iso});continue;}
try{
el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,view:window}));
el.click();el.focus();
if(el.tagName==='INPUT'&&!el.readOnly&&(el.getAttribute('aria-autocomplete')||el.placeholder))setValue(el,answer);
}catch(e){}
var picked=null,seenOptions=[];
for(var i=0;i<20&&!picked;i++){
await new Promise(function(r){setTimeout(r,100);});
var options=[].slice.call(document.querySelectorAll('[role="option"], [role="listbox"] li')).filter(visible);
if(!options.length)continue;
seenOptions=options.slice(0,10).map(function(o){return (o.textContent||'').trim();});
var best=null,bestScore=0;
options.forEach(function(o){var s=scoreOption((o.textContent||'')+' '+(o.getAttribute('data-value')||''),answer);if(s>bestScore){best=o;bestScore=s;}});
if(best){picked=(best.textContent||'').trim();['mousedown','mouseup','click'].forEach(function(t){best.dispatchEvent(new MouseEvent(t,{bubbles:true,cancelable:true,view:window}));});}
}
if(!picked&&el.tagName==='INPUT'){
['keydown','keypress','keyup'].forEach(function(t){el.dispatchEvent(new KeyboardEvent(t,{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));});
var typed=(el.value||'').trim();
if(typed&&norm(typed).indexOf(norm(answer))>=0)picked=typed;
}
if(picked)report.filled.push({kind:'combobox',label:label.slice(0,120),value:picked});
else report.unanswered.push({kind:'combobox',label:label.slice(0,120),options:seenOptions,note:seenOptions.length?'no option matches "'+answer+'"':'no options appeared'});
}
window.__jobpilotWidgetsReport=report;
console.log('JobPilot widgets report',JSON.stringify(report));
})();
})(${matchers});`;
}
