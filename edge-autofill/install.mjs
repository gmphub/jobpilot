import {readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';

const root=resolve(process.argv[2] || join(homedir(),'JobPilot-Edge-Extension'));
const src=fileURLToPath(new URL('.',import.meta.url));
const read=f=>readFileSync(join(root,f),'utf8');
const manifest=JSON.parse(read('manifest.json'));
if(manifest.background.service_worker!=='dist/background.js' && manifest.background.service_worker!=='auto-worker.js') throw Error('Unsupported extension build');
const backup=join(homedir(),'.config/jobpilot','before-auto-'+Date.now());
mkdirSync(backup,{recursive:true,mode:0o700});
for(const f of ['manifest.json','host/main.ts','host/automatic.mjs','auto-worker.js','automatic.js','popup.html','status.js']){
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
copyFileSync(join(src,'automatic.mjs'),join(root,'host/automatic.mjs'));
writeFileSync(join(root,'auto-worker.js'),"importScripts('dist/background.js');\n"+readFileSync(join(src,'worker.js'),'utf8'));
copyFileSync(join(src,'automatic.js'),join(root,'automatic.js'));
copyFileSync(join(src,'status.js'),join(root,'status.js'));
const popup=read('popup.html');
if(!popup.includes('src="status.js"')) writeFileSync(join(root,'popup.html'),popup.replace('</body>','<script src="status.js"></script></body>'));
manifest.background.service_worker='auto-worker.js';
manifest.version='0.8.0';
manifest.name='JobPilot ATS Assistant';
const first='https://careers.firstam.com/apply*';
const entry=manifest.content_scripts.find(s=>s.js.includes('dist/content.js'));
if(!manifest.host_permissions.includes(first)) manifest.host_permissions.push(first);
manifest.content_scripts=manifest.content_scripts.filter(s=>!s.js.includes('automatic.js'));
manifest.content_scripts.push({matches:[...entry.matches,first],js:['automatic.js'],run_at:'document_idle',all_frames:false});
writeFileSync(join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Previous build saved at',backup);
