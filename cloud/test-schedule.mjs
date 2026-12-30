import test from 'node:test';
import assert from 'node:assert/strict';
import {activity, budget, canLaunch, ceiling, checkQueue, free, refresh, slot, desktopRoute, handoff, heldSignature, searchRevision, needsBrowser, nextAlarm} from './schedule.mjs';

const now=Date.parse('2026-03-01T04:30:00Z'),started=new Date(now-300000).toISOString();
const info={maxConcurrentSessions:4,allowedBrowserAcquisitions:1,activeSessions:[],usedBrowserTimeSeconds:0};
test('require both a verified deployment and exact live limits',()=>{
  assert.equal(canLaunch(info,'4'),true);
  for(const pin of [undefined,null,4,'3','5',''])assert.equal(free(info,pin),false);
  for(const n of [undefined,0,1,3,'4',200])assert.equal(free({...info,maxConcurrentSessions:n},'4'),false);
  for(const time of [undefined,'0',null,-1,NaN,Infinity])
    assert.equal(free({...info,usedBrowserTimeSeconds:time},'4'),false);
  assert.equal(canLaunch({...info,activeSessions:[{}]},'4'),false);
  for(const count of [0,-1,'1',NaN,0.5])
    assert.equal(canLaunch({...info,allowedBrowserAcquisitions:count},'4'),false);
  assert.equal(canLaunch({...info,usedBrowserTimeSeconds:450},'4'),true);
  assert.equal(canLaunch({...info,usedBrowserTimeSeconds:450.1},'4'),false);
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
  const listing={...entry,job:{...entry.job,source:'LinkedIn alert',tags:['LinkedIn job alert']}};
  const tagged={...listing,job:{...listing.job,tags:['LinkedIn job alert','LinkedIn Easy Apply']}};
  assert.notEqual(key([listing]),key([tagged]));
  assert.equal(key([listing]),key([{...listing,job:{...listing.job,tags:['other']}}]));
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

const pending={enabled:true,pending:1,expired:0,signature:'fresh'};
const {day}=budget(null,now);
const midnight=(day+1)*86400000;
const route=(spent,used,when=now,queue=pending)=>handoff(when,{day,spent},
  {...info,usedBrowserTimeSeconds:used},'4',queue);

test('one slot left stays in cloud, either meter can exhaust the last safe slot',()=>{
  assert.equal(route(450000,450).macRequired,false);
  for(const record of [route(450001,0),route(0,450.001),route(ceiling,0)]){
    assert.equal(record.reason,'daily-limit');
    assert.equal(record.macRequired,true);
    assert.deepEqual(desktopRoute(record,now),{mode:'all',reason:'daily-limit',validUntil:now+100000});
    assert.equal(desktopRoute(record,now+100000),null);
  }
  const busy={...info,allowedBrowserAcquisitions:0,activeSessions:[{}]};
  assert.equal(handoff(now,null,busy,'4',pending).macRequired,false);
  for(const record of [route(ceiling,0,now,{enabled:false}),route(-1,500),
      handoff(now,null,info,'3',pending),handoff(now,null,null,'4',pending)]){
    assert.equal(record.macRequired,false);
    assert.equal(desktopRoute(record,now).mode,'standby');
  }
});

test('midnight cuts off desktop claims even across sleep and wakes cloud immediately',()=>{
  assert.equal(nextAlarm(now,false),now+300000);
  assert.equal(nextAlarm(now,true),now+10000);
  assert.equal(nextAlarm(midnight-200000,false),midnight+1000);
  const end=route(ceiling,450,midnight-15000);
  assert.equal(Date.parse(end.until),midnight);
  assert.equal(desktopRoute(end,midnight-1).mode,'all');
  assert.equal(desktopRoute(end,midnight),null);
  assert.equal(desktopRoute(end,midnight+3600000),null);
  assert.equal(route(ceiling,0,midnight).reason,'cloud');
  assert.equal(route(0,0,midnight-slot).reason,'midnight');
  assert.equal(route(0,0,midnight-slot,{...pending,pending:0}).macRequired,false);
});

test('stale or contradictory replies never grant desktop access to fresh work',()=>{
  const ready=route(ceiling,0);
  for(const record of [null,{}, {mode:'all'}, {...ready,macRequired:false}, {...ready,applicationEnabled:false},
    {...ready,reason:'other'}, {...ready,reason:'cloud'}, {...ready,at:'bad'},
    {...ready,until:new Date(now+100001).toISOString()}])
    assert.equal(desktopRoute(record,now),null);
  const overlap={...route(0,500,midnight-1000),until:new Date(midnight+1000).toISOString()};
  assert.equal(desktopRoute(overlap,midnight-1),null);
  assert.equal(desktopRoute(ready,now-1),null);
});

test('expired preparations can wake the Mac and retry on the next cloud day',async()=>{
  const session={uid:'a',started,projectId:'demo',idToken:'demo'};
  const fields={uid:{stringValue:'a'},started:{timestampValue:started},enabled:{booleanValue:true}};
  const row=state=>({document:{name:'row-'+state,fields:{...fields,state:{stringValue:state},
    updated:{timestampValue:new Date(Date.now()-180000).toISOString()},leaseSeconds:{integerValue:'120'}}}});
  const queue=await checkQueue(session,async url=>Response.json(url.endsWith(':runQuery')?
    ['preparing','reserved','uncertain','confirmed'].map(row):{fields}));
  assert.equal(queue.expired,1);
  assert.equal(queue.pending,1);
  assert.equal(queue.signature,queue.leases);
  const recovery=route(0,0,now,queue);
  assert.equal(recovery.macRequired,true);
  assert.equal(desktopRoute(recovery,now).mode,'standby');
  const previous={history:'a',deferred:queue.leases,day};
  assert.equal(needsBrowser(previous,'a',queue,now),false);
  assert.equal(needsBrowser(previous,'a',queue,midnight),true);
  assert.equal(needsBrowser(previous,'a',pending,now),true);
  assert.equal(needsBrowser(previous,'b',{pending:0},now),true);
  assert.equal(needsBrowser(previous,'a',{pending:0},midnight),false);
});

test('only an unchanged held set sleeps, and new selections or evidence wake it', async()=>{
  const entry={first:new Date(now-400).toISOString(),job:{id:'vacancy',url:'https://example.test/1'}};
  const rev=new Date(now).toISOString();
  const auth={uid:'a',projectId:'demo',idToken:'demo'};
  const clock=await searchRevision(auth,async url=>{
    assert.equal(new URL(url).search,'?mask.fieldPaths=jobSearchUpdatedAt');
    return Response.json({fields:{jobSearchUpdatedAt:{stringValue:rev}}});
  });
  assert.equal(clock,rev);
  assert.equal(await searchRevision(auth,async()=>Response.json({})), '');
  await assert.rejects(searchRevision(auth,async()=>new Response('',{status:403})));
  const history=activity([entry],started,now,rev);
  const done={complete:true,held:1};
  const held=heldSignature(pending,pending,done);
  assert.equal(held,pending.signature);
  assert.equal(heldSignature(pending,{...pending,signature:'other'},done),undefined);
  assert.equal(heldSignature(pending,pending,{...done,complete:false}),undefined);
  assert.equal(heldSignature(pending,pending,{...done,held:2}),undefined);
  assert.equal(needsBrowser({history,held},history,pending,now),false);
  assert.equal(needsBrowser({history,held},history,{...pending,signature:'other'},now),true);
  const revision=activity([entry],started,now,new Date(now+5).toISOString());
  assert.equal(needsBrowser({history,held},revision,{pending:0},now),true);
  assert.equal(needsBrowser({history,held},revision,pending,now),true);
  assert.notEqual(activity([{...entry,job:{...entry.job,employmentType:'Full-time'}}],started,now,rev),history);
});
