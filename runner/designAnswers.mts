import type { AgentMaterials } from '../src/lib/agentMaterials';
import type { AgentField } from '../src/lib/agentTypes';
import { loadConfirmedFacts, validateFacts } from './confirmedAnswers.mts';

// The unit, currency, period and amount are all part of an availability answer.
function designQuestion(label: string) {
  const text = label.toLowerCase().replace(/\s+/g,' ').trim().replace(/[?.*]+$/, '').trim();
  const offer = /^how many days (?:a|per|each) week (?:can|could|would) you (?:give us|work|offer|commit|commit to|be available) (?:at|for|on) (?:£|gbp ?)\s*([12]),?000(?: (?:a|per) month| monthly|\/month)(,? and (?:at |for )?(?:£|gbp ?)\s*2,?000(?: (?:a|per) month| monthly|\/month))?$/.exec(text);
  if (offer) return offer[2] ? (offer[1] === '1' ? 'pair' : undefined) : offer[1] === '1' ? 'low' : 'high';
  if (/^(?:name|describe) a product (?:whose charts or numbers you find beautiful|with (?:great|good|excellent) (?:chart design|data visuali[sz]ation))\. (?:point to one detail and say what it gets right|explain one detail (?:you like|that works well))$/.test(text)) return 'chart';
  if (/^link to your portfolio and to the best-looking number-heavy screen you designed\. what was your own part in it(?:\? if it's private, send the closest one you can share)?$/.test(text)) return 'sample';
}

export function isSavedDesignQuestion(label: string) { return !!designQuestion(label); }

export function savedDesignAnswer(field: AgentField, m: AgentMaterials, envelope?: unknown) {
  if (!field.required || !['text','number','textarea'].includes(field.kind) || field.options.length) return;
  const question = designQuestion(field.label);
  if (!question) return;
  const facts = envelope === undefined ? loadConfirmedFacts(m.profile.email) : validateFacts(envelope,m.profile.email);
  if (!facts) return;
  const day = (s?:string) => s && /^[1-7]$/.test(s) ? s : undefined;
  const low = day(facts.gbp1000Days), high = day(facts.gbp2000Days);
  const number = question === 'low' ? low : question === 'high' ? high : undefined;
  const link = (s?:string) => s && /^https:\/\/[a-z\d.-]+\.[a-z]{2,}(?:\/[^\s<>]*)?$/i.test(s);
  let value: string | undefined;
  if (number) {
    if (+number < (field.min ?? 0) || +number > (field.max ?? 7)) return;
    value = number;
  } else if (field.kind !== 'number') {
    if (question === 'pair' && low && high && +low <= +high)
      value = low+' days a week at £1,000 per month and '+high+' days a week at £2,000 per month.';
    if (question === 'chart') value = facts.chartDesignExample;
    if (question === 'sample' && link(m.profile.portfolio) && link(facts.progressSampleUrl) && facts.progressContribution)
      value = [m.profile.portfolio,facts.progressSampleUrl,facts.progressContribution].join('\n');
  }
  if (value && value.length <= (field.maxLength ?? Infinity)) return value;
}
