import { runMail } from './mail.mts';
import { createMailStore } from './mailStore.mts';
import { dispatchSelfTest, validSender, verifySender } from '../runner/emailDispatch.mts';
import { validateFacts } from '../runner/confirmedAnswers.mts';
import { fingerprint } from './schedule.mjs';

export const mailCommands=['mail-connect','mail-check','mail-on','mail-off','mail-test'];

export async function mailStatus(store) {
  const values=await store.get(['mailConnected','mailEnabled','mailLast','mailTest','mailProbe']);
  return {connected:!!values.get('mailConnected'),enabled:!!values.get('mailEnabled'),
    last:values.get('mailLast'),test:values.get('mailTest'),proof:values.get('mailProbe')};
}

export async function connectMail({body,cfg,revision,store,save}) {
  if (await store.get('mailEnabled') || !body || body.revision!==revision ||
      Object.keys(body).length!==4 || !Array.isArray(body.locks) || body.locks.length>300 ||
      body.locks.some(key=>typeof key!=='string' || !/^[a-f0-9]{64}$/.test(key)) ||
      !validSender(body.sender,cfg.answers?.email) || !validateFacts(body.answers,body.sender.email) ||
      !await verifySender(body.sender)) throw Error('Invalid sender.');
  await store.delete(['mailProbe','mailCursor']);
  for (const key of body.locks) await store.put('mailKey:'+key,true);
  await save({...cfg,mailSender:body.sender,answers:body.answers});
  await store.put('mailConnected',true);
}

export async function scheduleMail({store,revision,command}) {
  const proof=await store.get('mailProbe');
  if (proof?.revision!==revision || !proof.documents || !proof.facts || Date.now()-proof.at>900000)
    throw Error('Run a current mail check first.');
  await store.transaction(async tx=>{
    if (command==='mail-test') {
      // Only a scheduled alarm can consume this one-shot request. Never reset
      // an existing test, including after a timeout or a Worker upgrade.
      if (await tx.get('mailTest')) return;
      await tx.put('mailTest',{state:'queued',at:Date.now()});
    } else if (command==='mail-on') {
      await tx.delete('mailCursor');
      await tx.put('mailEnabled',true);
    } else throw Error('Unknown action.');
    await tx.setAlarm(Date.now()+10000);
  });
}

export async function testOnAlarm(store,credentials) {
  if ((await store.get('mailTest'))?.state!=='queued') return false;
  const state=await dispatchSelfTest(credentials,async()=>{
    if ((await store.get('mailTest'))?.state!=='queued') return false;
    await store.put('mailTest',{state:'reserved',at:Date.now()});
    await store.sync();
    return true;
  });
  await store.put('mailTest',{state,at:Date.now()});
  return true;
}

// Count before running the sender so an interrupted Worker cannot reset the
// budget. These keys contain digests only. Permanent mail locks never expire.
export function mailPreparation(store) {
  return {
    async begin(key,role) {
      if (await store.get('mailKey:'+role)) return 'locked';
      const name='mailPrep:'+key;
      const previous=await store.get(name);
      if (previous!==undefined && previous!==1) return 'exhausted';
      await store.put(name, previous===1 ? 2 : 1);
      await store.sync();
      return previous===1 ? 'retry' : 'first';
    },
    async clear(key) { await store.delete('mailPrep:'+key); }
  };
}

export async function processMail({store,cfg,auth,records,version,queue,revision,probe=false,onStep}) {
  // Avoid downloading the full private workspace and every queue row on
  // unchanged alarms. Retry unfinished work even when the publication is idle.
  const cursor=await fingerprint(JSON.stringify([version,revision,records,queue.signature,queue.leases]));
  const previous=await store.get('mailCursor');
  if (!probe && version && previous?.key===cursor && Date.now()-previous.at<3600000) {
    await store.put('mailLast',{action:'idle',at:Date.now()});
    return;
  }
  if (!probe) await store.delete('mailCursor');
  let step='start';
  const result=await runMail({db:createMailStore(auth),credentials:cfg.mailSender,answers:cfg.answers,records,probe,
    onStep:name=>{step=name;onStep?.(name);},
    preparation:mailPreparation(store),
    claim:async key=>{
      const name='mailKey:'+key;
      if (await store.get(name)) return false;
      await store.put(name,true);
      await store.sync();
      return true;
    },
    receipt:{
      read:()=>store.get('mailReceipt'),
      async save(value){await store.put('mailReceipt',value);await store.sync();},
      clear:()=>store.delete('mailReceipt')
    }
  });
  const at=Date.now();
  if (probe) {
    if (result.action!=='probe' || !result.documents || !result.facts) throw Error('Mail check failed.');
    await store.put('mailProbe',{...result,at,revision});
    return;
  }
  await store.put('mailLast',{action:result.action,at,...(result.action==='retry'?{step}:{})});
  if (result.action==='idle') await store.put('mailCursor',{key:cursor,at});
  return result.action;
}
