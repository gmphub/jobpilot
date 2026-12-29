import { createHash } from 'node:crypto';
import { lstatSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import type { AgentTask } from '../src/lib/agentDesk';
import { loadConfirmedFacts, readPrivateJson } from './confirmedAnswers.mts';
import { dispatchApplication, validSender, type EmailGate } from './emailDispatch.mts';

function localSender(email:string) {
  const answers = process.env.JOBPILOT_ANSWER_FILE;
  const path = process.env.JOBPILOT_MAIL_FILE || (answers && join(dirname(answers),'application-gmail.json'));
  if (!path || !isAbsolute(path) || !process.getuid) return;
  try {
    const folder = dirname(path);
    const dir = lstatSync(folder);
    if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077)) return;
    const credentials = readPrivateJson(path);
    if (validSender(credentials,email)) return {folder,credentials};
  } catch { return; }
}

export async function runEmailApplication(task:AgentTask, gate:EmailGate) {
  const sender = task.materials.profile.email;
  const config = localSender(sender);
  return dispatchApplication(task,gate,{
    credentials:config?.credentials,
    facts:loadConfirmedFacts(sender) ?? {},
    async claim(key) {
      if (!config) return false;
      const digest = createHash('sha256').update(task.key).digest('hex');
      writeFileSync(join(config.folder,'email-'+key+'.lock'),digest+'\n',{flag:'wx',mode:0o600,flush:true});
      return true;
    }
  });
}
