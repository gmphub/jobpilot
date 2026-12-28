import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {relevant} from '../public/automation/scan.mjs';

const root=new Set('version source checkedAt fetchedAt status reason retryAt retryPage nextPage cycleStartedAt requests received jobs'.split(' '));
const fields=new Set('guid applicationLink title description companyName locationRestrictions categories parentCategories seniority employmentType minSalary maxSalary currency pubDate expiryDate seenAt'.split(' '));
const validTime=value=>typeof value==='string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString()===value;
const positive=value=>Number.isSafeInteger(value) && value>0;
function keys(item,allowed){
  assert(item && typeof item==='object' && !Array.isArray(item));
  for (const k of Object.keys(item))assert(allowed.has(k),'Unexpected snapshot field: '+k);
}
export function validateHimalayas(data) {
  keys(data,root);
  assert(data.version===1 && data.source==='Himalayas');
  assert(validTime(data.checkedAt) && validTime(data.cycleStartedAt));
  assert(data.cycleStartedAt<=data.checkedAt);
  assert(data.status==='ok' || data.status==='partial');
  assert(data.status==='partial' && data.fetchedAt===null ||
    validTime(data.fetchedAt) && data.fetchedAt<=data.checkedAt);
  if(data.status==='partial') {
    assert(['rate-limit','unavailable','invalid'].includes(data.reason));
    if(data.reason==='rate-limit')assert(validTime(data.retryAt));
    assert(positive(data.retryPage));
  } else assert(!data.reason && !data.retryAt && !data.retryPage);
  assert(positive(data.nextPage) && data.nextPage>=3 && data.nextPage<=100000);
  assert(Number.isSafeInteger(data.requests) && data.requests>=0 && data.requests<=6);
  assert(Number.isSafeInteger(data.received) && data.received>=0);
  assert(Array.isArray(data.jobs));
  const seen=new Set();
  for(const item of data.jobs){
    keys(item,fields);
    for(const k of ['guid','applicationLink']){
      assert(typeof item[k]==='string' && item[k].length<=3000);
      const url=new URL(item[k]);
      assert(url.protocol==='https:' && !url.username && !url.password);
    }
    assert(!seen.has(item.guid));seen.add(item.guid);
    for(const k of ['title','companyName','description'])assert(typeof item[k]==='string' && item[k].trim());
    assert(relevant(item.title) && item.description.length<=8000);
    for(const k of ['locationRestrictions','categories','parentCategories','seniority'])
      assert(Array.isArray(item[k]) && item[k].every(v=>typeof v==='string' && v.length<=120));
    for(const k of ['employmentType','currency'])if(k in item)assert(typeof item[k]==='string');
    for(const k of ['minSalary','maxSalary'])if(k in item)assert(Number.isFinite(item[k]));
    for(const k of ['pubDate','expiryDate'])if(k in item)assert(positive(item[k]) && item[k]<1e11);
    assert(!item.expiryDate || item.expiryDate*1000>Date.parse(data.checkedAt));
    assert(validTime(item.seenAt) && item.seenAt<=data.checkedAt);
  }
  return data;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const result=validateHimalayas(JSON.parse(readFileSync(process.argv[2],'utf8')));
  console.log('Validated Himalayas snapshot:',result.status,result.jobs.length,'relevant active listings');
}
