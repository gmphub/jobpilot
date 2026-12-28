import test from 'node:test';
import assert from 'node:assert/strict';
import {activity, budget, canLaunch, ceiling, checkQueue, free, refresh, slot} from './schedule.mjs';

const now=Date.parse('2026-03-01T04:30:00Z'),started=new Date(now-300000).toISOString();
const info={maxConcurrentSessions:3,allowedBrowserAcquisitions:1,activeSessions:[]};
test('free-only gate rejects unrecognized, busy or throttled accounts',()=>{
  assert.equal(canLaunch(info),true);
  for(const n of [undefined,0,1,'3',200])assert.equal(free({...info,maxConcurrentSessions:n}),false);
  assert.equal(canLaunch({...info,activeSessions:[{}]}),false);
  assert.equal(canLaunch({...info,allowedBrowserAcquisitions:0}),false);
});
test('refuse overspending, midnight overlap and corrupt budget',()=>{
  const {day}=budget(null,now);
  assert.equal(budget({day,spent:ceiling-slot},now).available,true);
  for(const spent of [ceiling-slot+1,-1,NaN])assert.equal(budget({day,spent},now).available,false);
  assert.equal(budget(null,(day+1)*86400000-1000).available,false);
  assert.equal(budget({day,spent:ceiling},now+86400000).spent,0);
});
test('stable history across ordering and repeated scans, wakes on an upgraded link',()=>{
  const entry={first:new Date(now-1000).toISOString(),job:{id:'example',url:'https://example.org/a'}};
  const old={...entry,first:started};
  const later={...entry,first:new Date(now+10000).toISOString()};
  const next={...entry,job:{...entry.job,id:'b'}};
  const key=records=>activity(records,started,now);
  assert.equal(key([old,later]),'[]');
  assert.equal(key([old,entry,next]),key([next,{...entry,job:{...entry.job,postedAt:'today'}}]));
  assert.notEqual(key([entry]),key([{...entry,job:{...entry.job,applyUrl:'https://example.org/apply'}}]));
  assert.throws(()=>key([{first:'invalid'}]));
});
test('a session for another account is never accepted',async()=>{
  await assert.rejects(refresh({uid:'abc'},async()=>Response.json({user_id:'other',id_token:'dummy',refresh_token:'dummy'})));
});
test('paused, stale, pending and leased queue states',async()=>{
  const session={uid:'a',started,projectId:'demo',idToken:'demo'};
  const auth={uid:{stringValue:'a'},started:{timestampValue:started},enabled:{booleanValue:true}};
  let calls=0;
  const row=state=>({document:{name:'row-'+state,fields:{...auth,state:{stringValue:state},
    updated:{timestampValue:new Date().toISOString()},leaseSeconds:{integerValue:120}}}});
  const get=fields=>checkQueue(session,async(url,init)=>{
    ++calls;
    assert.equal(init.redirect,'error');
    return Response.json(url.endsWith(':runQuery')?[row('preparing'),row('queued')]:{fields});
  });
  assert.equal((await get({...auth,enabled:{booleanValue:false}})).enabled,false);
  assert.equal(calls,1);
  await assert.rejects(get({...auth,uid:{stringValue:'b'}}));
  const result=await get(auth);
  assert.equal(result.pending,1);
  assert.equal(result.preparing,1);
  assert.notEqual(result.signature,result.leases);
});
