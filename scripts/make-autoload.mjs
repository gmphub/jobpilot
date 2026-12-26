import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const dir='edge-autofill/contact/';
const manifest=JSON.parse(readFileSync(dir+'manifest.json','utf8'));
const files={};
for(const name of ['fields.js','popup.js','popup.html','settings.js','connect.js','desk.js',...Object.values(manifest.icons),'manifest.json'])
  files[name]=readFileSync(dir+name).toString('base64');
mkdirSync('dist',{recursive:true});
writeFileSync('dist/JobPilot-Autoload.html',readFileSync('scripts/autoload.html','utf8').replaceAll('VERSION_NUMBER',manifest.version).replace('BUNDLED_FILES',JSON.stringify(files)));
