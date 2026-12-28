import {execFileSync} from 'node:child_process';
import {appendFileSync,readFileSync,lstatSync} from 'node:fs';
import assert from 'node:assert/strict';
import {validateHimalayas} from './validate-himalayas.mjs';
import {validateFeed} from './validate-feed.mjs';

const base=process.env.BASE_SHA;
assert(/^[a-f0-9]{40}$/.test(base));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'});
const files=git('diff','--no-renames','--name-only','-z',base,'HEAD').split('\0').filter(Boolean);
const path='public/automation/jobs.json';
const digest='public/automation/last-digest-jobs.json';
const meta='public/automation/last-digest.json';
const himalayas='public/automation/himalayas.json';
const snapshots=[path,digest,meta,himalayas];
const onlyFeed=files.includes(path) && files.every(f=>snapshots.includes(f));
if(files.includes(himalayas)){
  assert(lstatSync(himalayas).isFile());
  validateHimalayas(JSON.parse(readFileSync(himalayas,'utf8')));
}
if(files.includes(path)){
  for(const file of files.filter(f=>snapshots.includes(f))) assert(lstatSync(file).isFile());
  const read=f=>JSON.parse(readFileSync(f,'utf8'));
  const current=read(path);
  validateFeed(current,JSON.parse(git('show',base+':'+path)));
  if(files.includes(digest)||files.includes(meta)){
    assert.deepEqual(read(digest),current);
    const stamp=read(meta);
    assert.deepEqual(Object.keys(stamp).sort(),['at','date']);
    assert(Number.isFinite(Date.parse(stamp.at)) && /^\d{4}-\d\d-\d\d$/.test(stamp.date));
  }
}
console.log(onlyFeed?'Validated snapshot-only change':'Full code checks required');
if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,'only_feed='+onlyFeed+'\n');
