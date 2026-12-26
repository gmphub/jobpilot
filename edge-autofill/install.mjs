import {readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';

const root=resolve(process.argv[2] || join(homedir(),'JobPilot-Edge-Extension'));
const src=fileURLToPath(new URL('.',import.meta.url));
const read=f=>readFileSync(join(root,f),'utf8');
const manifest=JSON.parse(read('manifest.json'));
const configDir=join(homedir(),'.config/jobpilot');
const configPath=join(configDir,'automatic.json');
const profilePath=join(configDir,'extension-profile.json');
const cvPath=join(configDir,'approved-cv.pdf');
if (!existsSync(profilePath) || !existsSync(cvPath)) {
  throw Error('Verified local JobPilot profile and approved-cv.pdf are required before installing automatic filling.');
}
const cvBytes=readFileSync(cvPath);
if (cvBytes.subarray(0,5).toString() !== '%PDF-') throw Error('Approved CV is not a valid PDF.');
const approvedHash=createHash('sha256').update(cvBytes).digest('hex');
if (!existsSync(configPath)) {
  mkdirSync(configDir,{recursive:true,mode:0o700});
  const settings={
    sites:['boards.greenhouse.io','job-boards.greenhouse.io','jobs.lever.co','jobs.ashbyhq.com','careers.firstam.com'],
    approvedHash,
    professional:{},
    address:{},
    postings:{}
  };
  writeFileSync(configPath,JSON.stringify(settings,null,2)+'\n',{mode:0o600,flag:'wx'});
  console.log('Created local automatic-filling settings with a SHA-256-pinned approved CV.');
} else {
  const settings=JSON.parse(readFileSync(configPath,'utf8'));
  if (settings.approvedHash !== approvedHash) throw Error('automatic.json CV hash differs from approved-cv.pdf. Reconcile the approved CV before installation.');
  console.log('Existing automatic-filling settings and CV hash verified; settings preserved.');
}
if(manifest.background.service_worker!=='dist/background.js' && manifest.background.service_worker!=='auto-worker.js') throw Error('Unsupported extension build');
const backup=join(homedir(),'.config/jobpilot','before-auto-'+Date.now());
mkdirSync(backup,{recursive:true,mode:0o700});
for(const f of ['manifest.json','host/main.ts','host/automatic.mjs','host/field-mapping.mjs','host/receipts.mjs','auto-worker.js','automatic.js','popup.html','status.js','confirmation.js','documents.js','contact-fields.js','contact-popup.js','contact-desk.js']){
  if(existsSync(join(root,f))) copyFileSync(join(root,f),join(backup,f.replace('/','-')));
}
const main=read('host/main.ts');
if(!main.includes('write(await handleMessage(message));')&&!main.includes('application.auto')) throw Error('Unknown host version');
if(!main.includes('application.auto')){
  writeFileSync(join(root,'host/main.ts'),main.replace('write(await handleMessage(message));',
    `if ((message as {type?:string})?.type === 'application.auto') {
          // @ts-ignore Local JS adapter, only loaded for automatic filling.
          const { automatic } = await import('./automatic.mjs');
          write(await automatic(message));
        } else write(await handleMessage(message));`));
}
copyFileSync(join(src,'receipts.mjs'),join(root,'host/receipts.mjs'));
copyFileSync(join(src,'automatic.mjs'),join(root,'host/automatic.mjs'));
copyFileSync(join(src,'field-mapping.mjs'),join(root,'host/field-mapping.mjs'));
writeFileSync(join(root,'auto-worker.js'),"importScripts('dist/background.js');\n"+readFileSync(join(src,'worker.js'),'utf8'));
copyFileSync(join(src,'automatic.js'),join(root,'automatic.js'));
copyFileSync(join(src,'status.js'),join(root,'status.js'));
copyFileSync(join(src,'documents.js'),join(root,'documents.js'));
const popup=read('popup.html');
for(const file of ['fields.js','popup.js','desk.js']) copyFileSync(join(src,'contact',file),join(root,'contact-'+file));
const scripts=['contact-fields.js','contact-popup.js','status.js','documents.js'].filter(file=>!popup.includes('src="'+file+'"')).map(file=>'<script src="'+file+'"></script>').join('\n');
if(scripts) writeFileSync(join(root,'popup.html'),popup.replace('</body>',scripts+'</body>'));
manifest.background.service_worker='auto-worker.js';
manifest.version='0.13.3';
if (!manifest.permissions.includes('activeTab')) manifest.permissions.push('activeTab');
manifest.content_scripts=manifest.content_scripts.filter(s=>!s.js.includes('contact-desk.js'));
manifest.content_scripts.push({matches:['https://gmphub.github.io/jobpilot/*'],js:['contact-desk.js'],run_at:'document_idle'});
if (!manifest.permissions.includes('scripting')) manifest.permissions.push('scripting');
if (!manifest.host_permissions.includes('https://gmphub.github.io/*')) manifest.host_permissions.push('https://gmphub.github.io/*');
manifest.name='JobPilot ATS Assistant';
const first='https://careers.firstam.com/apply*';
const entry=manifest.content_scripts.find(s=>s.js.includes('dist/content.js'));
if(!manifest.host_permissions.includes(first)) manifest.host_permissions.push(first);
manifest.content_scripts=manifest.content_scripts.filter(s=>!s.js.includes('automatic.js') && !s.js.includes('confirmation.js'));
manifest.content_scripts.push({matches:[...entry.matches,first],js:['automatic.js'],run_at:'document_idle',all_frames:true});
// Only inject in the top-level Quick Apply form, never the account area.
const aquent='https://talent.aquent.com/quick-apply/*';
if(JSON.parse(readFileSync(configPath,'utf8')).sites?.includes('talent.aquent.com')){
  if(!manifest.host_permissions.includes(aquent)) manifest.host_permissions.push(aquent);
  manifest.content_scripts.push({matches:[aquent],js:['automatic.js','confirmation.js'],run_at:'document_idle',all_frames:false});
}
copyFileSync(join(src,'confirmation.js'),join(root,'confirmation.js'));
if (!manifest.permissions.includes('storage')) manifest.permissions.push('storage');
manifest.content_scripts.push({matches:[...entry.matches,first,'https://gmphub.github.io/jobpilot/*'],js:['confirmation.js'],run_at:'document_idle',all_frames:true});
writeFileSync(join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Previous build saved at',backup);
