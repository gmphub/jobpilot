import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {zipSync} from 'fflate';
const dir='edge-autofill/contact/';
const manifest=JSON.parse(readFileSync(dir+'manifest.json','utf8'));
const files={};
for(const file of ['manifest.json','popup.html','popup.js','settings.js','connect.js','fields.js','desk.js',...Object.values(manifest.icons)])
  files['JobPilot/'+file]=readFileSync(dir+file);
mkdirSync('dist',{recursive:true});
writeFileSync('dist/JobPilot.zip',zipSync(files));
const labels=[['linkedin profile','linkedin'],['linkedin url','linkedin'],['portfolio url','portfolio'],['personal website','portfolio'],['professional summary','summary'],['current location','location'],['highest degree','degree'],['university name','institution'],['headline','headline'],['skills','skills']];
writeFileSync('dist/jobpilot-extension.json',JSON.stringify({version:manifest.version,labels}));
import './make-autoload.mjs';
