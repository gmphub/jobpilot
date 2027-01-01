import { cloudScanWatch, scanStatus } from './scanWatch.mjs';
import { DurableObject } from 'cloudflare:workers';
import { launch, limits } from '@cloudflare/playwright';
import { OWNER_UIDS } from '../src/lib/access';
import { validateFacts } from '../runner/confirmedAnswers.mts';
import { deskSource, inspectSource } from './dist/payload.mjs';
import { mailCommands, mailStatus, connectMail, scheduleMail, testOnAlarm, processMail } from './mailScheduler.mjs';
import { createMailStore } from './mailStore.mts';
import { directRecord, discoveryDue, recoverDirect } from './directRecovery.mjs';
import { boardRecord, recoverBoards } from './boardRecovery.mjs';
import { openDesk } from './workspace.mjs';
import { processDesk } from './run.mts';
import { notifyLinkedInPrep } from './notice/linkedInPrep.mts';
import { checkFirst, storageLedger } from './notice/first.mjs';
import { activity, budget, canLaunch, checkQueue, fingerprint, free, refresh, handoff, heldSignature, searchRevision, needsBrowser, nextAlarm, slot, withinAllowance } from './schedule.mjs';

const feedURL='https://gmphub.github.io/jobpilot/automation/history.json';
const commands=['check','install','probe','enable','pause','tick','notify','status','route',...mailCommands];
const encode = value => new TextEncoder().encode(value);
const privateHeaders={'cache-control':'private, no-store','x-content-type-options':'nosniff'};
const pilot = env => env.PILOT.get(env.PILOT.idFromName('primary'));
async function historyRecords(){
  const feed=await fetch(feedURL,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(!feed.ok)throw Error();
  const text=await feed.text();
  if(text.length>10000000)throw Error();
  const records=JSON.parse(text);
  if(!Array.isArray(records))throw Error();
  return records;
}
function authorized(req,secret) {
  if(!/^[a-f0-9]{64}$/.test(secret??''))return false;
  const actual=encode(req.headers.get('authorization')||'');
  const expected=encode('Bearer '+secret);
  return actual.length===expected.length && crypto.subtle.timingSafeEqual(actual,expected);
}
export default {
  async fetch(req,env) {
    const path=new URL(req.url).pathname.slice(1);
    if(req.method!=='POST' || !commands.includes(path) || !authorized(req,env.CONTROL))
      return new Response(null,{status:404,headers:privateHeaders});
    try {
      let body;
      if(path==='install' || path==='mail-connect'){
        const length=Number(req.headers.get('content-length'));
        if(!(length>0 && length<=(path==='install'?44000:60000)))throw Error();
        body=await req.json();
      }
      const result=await pilot(env).execute(path,body);
      return Response.json(result,{headers:privateHeaders});
    } catch {return Response.json({error:'unavailable'},{status:503,headers:privateHeaders});}
  }
};

// One actor shares the browser budget, a single publisher and the run lock.
// Applicant configuration is encrypted separately from operational counters.
export class Daily extends DurableObject {
  busy=false;
  get store(){return this.ctx.storage;}
  async key() {
    const raw=await crypto.subtle.digest('SHA-256',encode('JobPilot daily v1/'+this.env.CONTROL));
    return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
  }
  async save(cfg){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const box=await crypto.subtle.encrypt({name:'AES-GCM',iv},await this.key(),encode(JSON.stringify(cfg)));
    await this.store.put('credentials',{iv,box});
  }
  async load(){
    const {iv,box}=await this.store.get('credentials');
    const data=await crypto.subtle.decrypt({name:'AES-GCM',iv},await this.key(),box);
    return JSON.parse(new TextDecoder().decode(data));
  }
  async alarm(){
    // Arm the next check before processing. An interrupted application run
    // must not stop subsequent receipt checks or bypass the reservation.
    if(!await this.store.get('enabled'))return;
    await this.store.setAlarm(nextAlarm(Date.now(),this.busy));
    if(!await this.store.get('enabled')){
      await this.store.deleteAlarm();
      return;
    }
    // A GitHub timer outage must not delay the feed indefinitely. Keep the
    // optional guard independent of browser limits, mail, and receipt checks.
    const [result]=await Promise.all([
      this.execute('cron'),
      cloudScanWatch(this.store,this.env.GH_SCAN_DISPATCH).catch(()=>{})
    ]);
    // A Mac route poll may have acquired the actor while we were arming.
    if(result.busy && await this.store.get('enabled'))await this.store.setAlarm(nextAlarm(Date.now(),true));
  }
  async status(){
    const state=await this.store.get(['installed','enabled','probe','last','chronology','budget','condition','boards','direct','scanClock','linkedInPrep','receiptCheck']);
    const next=await this.store.getAlarm();
    return {revision:this.env.REVISION,next,installed:!!state.get('installed'),enabled:!!state.get('enabled'),
      probe:state.get('probe'),last:state.get('last'),cron:state.get('chronology'),condition:state.get('condition'),boards:state.get('boards'),direct:state.get('direct'),
      scanClock:scanStatus(this.env.GH_SCAN_DISPATCH,state.get('scanClock')),
      linkedInPrep:state.get('linkedInPrep'),receiptCheck:state.get('receiptCheck'),
      notification:storageLedger(this.store).status(),seconds:Math.ceil(budget(state.get('budget'),Date.now()).spent/1000),
      mail:await mailStatus(this.store),busy:this.busy};
  }
  async execute(command,body) {
    if(command==='status')return this.status();
    if(this.busy)return {...await this.status(),busy:true};
    this.busy=true;
    let stage='start', extra={};
    try {
      const now=Date.now();
      const verifiedMax=this.env.VERIFIED_FREE_MAX;
      if(command==='probe')await this.store.delete('probe');
      if(command==='cron')await this.store.put('chronology',now);
      const enabled=await this.store.get('enabled');
      if(command==='mail-off'){
        await this.store.put('mailEnabled',false);
      }else if(command==='route' && !enabled){
        extra.handoff=handoff(now,null,null,verifiedMax,{enabled:false});
      }else if(command==='pause'){
        await this.store.put('enabled',false);
        await this.store.deleteAlarm();
      }
      else if(command==='check'||command==='install') {
        stage='limits';
        const info=await limits(this.env.BROWSER);
        extra={free:free(info,verifiedMax),available:canLaunch(info,verifiedMax),
          concurrency:Number.isSafeInteger(info.maxConcurrentSessions)?info.maxConcurrentSessions:null,
          usedSeconds:Number.isFinite(info.usedBrowserTimeSeconds)?info.usedBrowserTimeSeconds:null};
        if(command==='install'){
          stage='configuration';
          if(!extra.free || enabled || await this.store.get('installed') ||
            body?.uid!==OWNER_UIDS[0] || body.projectId!=='jobpilot-14bc5' ||
            !/^[-A-Za-z0-9_]{1,64}$/.test(body.topic) || !validateFacts(body.answers,body.answers?.email))throw Error();
          stage='authentication';
          const token=await refresh(body);
          stage='authorization';
          const grant=await checkQueue({...body,idToken:token.idToken});
          if(!grant.enabled)throw Error();
          await this.save({...body,refreshToken:token.refreshToken});
          await this.store.put('installed',true);
        }
      } else if(command==='enable'){
        stage='probe-required';
        const proof=await this.store.get('probe');
        const last=await this.store.get('last');
        if(enabled || !proof || proof.revision!==this.env.REVISION || !Number.isSafeInteger(proof.at) ||
          proof.at>now || now-proof.at>900000 || last?.action!=='probe' || !last.complete)throw Error();
        stage='limits';
        if(!free(await limits(this.env.BROWSER),verifiedMax))throw Error();
        stage='schedule';
        await this.store.transaction(async tx=>{
          await tx.delete('probe');
          await tx.put('enabled',true);
          await tx.setAlarm(Date.now()+60000);
        });
      } else if(enabled || command==='probe') {
        stage='session';
        const cfg=await this.load();
        stage='authentication';
        const token=await refresh(cfg);
        if(token.refreshToken!==cfg.refreshToken)await this.save({...cfg,refreshToken:token.refreshToken});
        const {uid,started,projectId}=cfg;
        const auth={uid,started,projectId,ownerUid:uid,idToken:token.idToken};
        if(command==='route'){
          stage='authorization';
          const queue=await checkQueue(auth);
          stage='limits';
          // Start the TTL before sampling, so a response spanning midnight
          // can never authorize a new day with the previous day's meter.
          const sampledAt=Date.now();
          const info=queue.enabled ? await limits(this.env.BROWSER) : null;
          const previous=await this.store.get('budget');
          return {...await this.status(),busy:false,handoff:handoff(sampledAt,previous,info,verifiedMax,queue)};
        }
        const mailAdmin=mailCommands.includes(command);
        const mailActive=enabled && !!cfg.mailSender && !!await this.store.get('mailEnabled');
        const testDue=command==='cron' && (await this.store.get('mailTest'))?.state==='queued';
        if(mailAdmin || testDue){
          stage='mail-authorization';
          const queue=await checkQueue(auth);
          if(!enabled || !queue.enabled || !free(await limits(this.env.BROWSER),verifiedMax))throw Error();
          const control={store:this.store,revision:this.env.REVISION,command};
          if(command==='mail-connect'){
            stage='mail-connection';
            await connectMail({...control,cfg,body,save:next=>this.save(next)});
          }else{
            if(!cfg.mailSender || !await this.store.get('mailConnected'))throw Error();
            if(testDue){
              stage='mail-test';
              await testOnAlarm(this.store,cfg.mailSender);
            }else if(command==='mail-check'){
              stage='mail-check';
              await this.store.delete('mailProbe');
              const records=await historyRecords();
              await processMail({...control,auth,records,queue,cfg,probe:true});
            }else{
              stage='mail-schedule';
              await scheduleMail(control);
            }
          }
          await this.store.put('condition','ok');
          return {...await this.status(),busy:false};
        }
        const ledger=storageLedger(this.store);
        const notify=async()=>{
          const result=await checkFirst({auth,ledger,enabled,topic:cfg.topic});
          // Leave a diagnostic and try again on the next alarm. A failed
          // lookup never authorizes a submission or an extra notification.
          if(await this.store.get('receiptCheck')!==result.state)
            await this.store.put('receiptCheck',result.state);
          if(result.state==='error' && command!=='cron')throw Error();
          return result.reconcile;
        };
        stage='receipt';
        const reconcile=await notify();
        if(command!=='notify'){
          stage='authorization';
          const queue=await checkQueue(auth);
          let last={at:now,action:'paused'};
          if(queue.enabled){
            stage='history';
            const records=await historyRecords();
            stage='preferences';
            const metadata={};
            const revision=await searchRevision(auth,fetch,metadata);
            const changed=await fingerprint(activity(records,started,now,revision));
            if(mailActive && command!=='probe'){
              // Email has no dependency on browser minutes, slots or the Mac.
              // Finish the mail pass before taking a fresh browser snapshot.
              let action;
              // Never persist messages, mail content, tokens or exception text.
              let step='start';
              try{
                if(verifiedMax!=='4')throw Error();
                action=await processMail({store:this.store,cfg,auth,records,queue,version:metadata.version,
                  revision:this.env.REVISION,onStep:name=>{step=name;}});
              }catch{
                await this.store.put('mailLast',{action:'error',step,at:Date.now()});
              }
              if(['changed','confirmed','reconciled','review','uncertain'].includes(action)){
                if(action==='confirmed'||action==='reconciled')await notify();
                await this.store.setAlarm(Date.now()+15000);
                await this.store.put('condition','ok');
                return {...await this.status(),busy:false};
              }
            }
            // Only discovery can retry here. Sending always requires a separate
            // reservation. Store a fixed stage name and no exception text.
            if (command!=='probe' && verifiedMax==='4' && records.some(directRecord)) {
              const lastCheck=await this.store.get('direct');
              const cursor=await fingerprint(JSON.stringify([changed,metadata.version,queue.signature,queue.leases]));
              if (discoveryDue(lastCheck,now,this.env.REVISION,cursor)) {
                stage='employer-discovery';
                const stamp={at:now,revision:this.env.REVISION,cursor};
                let step='start';
                try {
                  const counts=await recoverDirect({db:createMailStore(auth),records,now,stage:name=>{step=name;}});
                  step='schedule';
                  await this.store.put('direct',{...stamp,...counts});
                  if (counts.checked) {
                    if (counts.updated) await this.store.delete('processed');
                    await this.store.setAlarm(Date.now()+15000);
                    await this.store.put('last',{at:now,action:'employer-discovery'});
                    await this.store.put('condition','ok');
                    return {...await this.status(),busy:false};
                  }
                } catch {
                  const prior=lastCheck?.revision===stamp.revision ? lastCheck.failures??0 : 0;
                  await this.store.put('direct',{...stamp,error:true,step,failures:Math.min(5,prior+1)});
                }
              }
            }
            // Refresh exact employer metadata without spending browser time.
            // A probe never edits the workspace. A provider outage must not
            // stop unrelated jobs, or make us reuse a stale workspace version.
            if(command!=='probe' && verifiedMax==='4' && records.some(boardRecord)){
              stage='boards';
              const cursor=await fingerprint(JSON.stringify([changed,metadata.version,queue.signature,queue.leases,this.env.REVISION]));
              const saved=await this.store.get('boardCursor');
              if(cursor!==saved?.cursor || saved.next || now-saved.at>=3600000){
                try{
                  const {changed:updated,checked,next}=await recoverBoards({db:createMailStore(auth),records,now,
                    offset:cursor===saved?.cursor ? saved.next : 0});
                  await this.store.put('boardCursor',{cursor,at:now,next});
                  await this.store.put('boards',{at:now,checked,updated});
                  if(updated){
                    await this.store.delete('processed');
                    await this.store.setAlarm(Date.now()+15000);
                    await this.store.put('last',{at:now,action:'board-recovery'});
                    await this.store.put('condition','ok');
                    return {...await this.status(),busy:false};
                  }
                }catch{
                  await this.store.put('boards',{at:now,error:true});
                }
              }
            }
            // Preparation has its own receipt ledger. A notification outage
            // must never block the browser, email or first-application alerts.
            if(enabled && verifiedMax==='4' && (command==='cron' || command==='tick')){
              try{
                const counts=await notifyLinkedInPrep({store:this.store,auth,topic:cfg.topic,records,version:metadata.version});
                await this.store.put('linkedInPrep',{at:now,...counts});
              }catch{
                await this.store.put('linkedInPrep',{at:now,error:true}).catch(()=>{});
              }
            }
            const previous=await this.store.get('processed');
            const probe=command==='probe';
            last.action='idle';
            if(probe || reconcile || needsBrowser(previous,changed,queue,now)) {
              stage='limits';
              const info=await limits(this.env.BROWSER);
              const previousBudget=await this.store.get('budget');
              const launchAt=Date.now();
              const remaining=budget(previousBudget,launchAt);
              if(!free(info,verifiedMax))throw Error();
              if(!remaining.available || !withinAllowance(info))last.action='daily-limit';
              else if(!canLaunch(info,verifiedMax))last.action='browser-busy';
              else {
                const session={uid,started,idToken:auth.idToken,cloudMail:mailActive};
                const setStage=name=>{stage=name;};
                const result=await this.browse({remaining,session,answers:cfg.answers,text:JSON.stringify(records),probe,setStage});
                last={at:now,action:probe?'probe':'run',...result};
                if(probe && result.complete)await this.store.put('probe',{at:Date.now(),revision:this.env.REVISION});
                if(!probe){
                  stage='receipt';
                  await notify();
                  if(result.complete || result.deferred>0){
                    const deferred=result.deferred>0 || result.held>0 ? await checkQueue(auth) : undefined;
                    // Defer only unsupported leases. Newly queued/reviewed work
                    // must still wake the worker on the next pass.
                    if(result.complete || (deferred && deferred.preparing===result.deferred && !deferred.pending))
                      await this.store.put('processed',{history:changed,held:heldSignature(queue,deferred,result),
                        deferred:result.deferred>0 ? deferred?.leases : undefined,day:remaining.day});
                  }
                }
              }
            }
          }
          await this.store.put('last',last);
        }
      }
      if(command!=='route')await this.store.put('condition','ok');
    }catch{
      extra={error:stage};
      if(command!=='route')await this.store.put('condition',stage);
    }finally{this.busy=false;}
    return {...await this.status(),...extra};
  }
  async browse({remaining,session,answers,text,probe,setStage}){
    const begin=Date.now();
    const {day,spent}=remaining;
    await this.store.put('budget',{day,spent:spent+slot});
    await this.store.sync();
    setStage('launch');
    let browser,timer,expired=false;
    const run=async()=>{
      browser=await launch(this.env.BROWSER,{keep_alive:10000,recording:false});
      if(expired){await browser.close();throw Error();}
      setStage('workspace');
      const desk=await openDesk(browser,session,deskSource,text).catch(error=>{
        const where=String(error?.message||'').match(/Cloud desk failed at (authentication|authorization|workspace|queue)\./);
        if(where)setStage('desk-'+where[1]);
        throw Error();
      });
      const h=desk.initial;
      if(!h.ready || !h.enabled || !h.synced || !h.hydrated || !h.scope || h.warning)throw Error();
      if(probe){
        // Verify isolated-world support in a blank second context. Do not visit
        // a real employer, claim a role, or even call the desk's next method.
        setStage('isolation');
        const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
        const page=await context.newPage();
        const cdp=await context.newCDPSession(page);
        await cdp.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
        await cdp.send('Fetch.disable');
        let isolated;
        cdp.on('Runtime.executionContextCreated',({context})=>{
          if(context.name==='jobpilot-check' && context.auxData?.type==='isolated')isolated=context;
        });
        await cdp.send('Runtime.enable');
        const {frameTree}=await cdp.send('Page.getFrameTree');
        const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{
          frameId:frameTree.frame.id,worldName:'jobpilot-check'
        });
        if(isolated?.id!==executionContextId || !isolated.uniqueId)throw Error();
        const {result}=await cdp.send('Runtime.callFunctionOn',{uniqueContextId:isolated.uniqueId,
          functionDeclaration:'function(){return typeof ('+inspectSource+') === "function" && location.href === "about:blank"}',
          returnByValue:true});
        if(result.value!==true)throw Error();
        await context.close();
        return {complete:true,pending:h.pending,blocked:h.blocked,confirmed:h.confirmed};
      }
      setStage('processing');
      return processDesk(desk,browser,inspectSource,answers,begin+60000);
    };
    try{
      return await Promise.race([run(),new Promise((_,reject)=>{
        timer=setTimeout(()=>{expired=true;reject(Error());},65000);
      })]);
    }finally{
      clearTimeout(timer);
      if(browser){
        const closed=await browser.close().then(()=>true,()=>false);
        if(closed && !expired){
          const elapsed=Date.now()-begin;
          await this.store.put('budget',{day,spent:spent+Math.max(15000,elapsed+10000)});
        }
      }
    }
  }
}
