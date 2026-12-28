import {build} from 'esbuild';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
const cwd=dirname(fileURLToPath(import.meta.url));
await mkdir(join(cwd,'dist'),{recursive:true});
const js=await build({entryPoints:[join(cwd,'desk.ts')],platform:'browser',format:'iife',bundle:true,
  write:false,minify:true,legalComments:'none',target:'chrome130',
  define:{'import.meta.env':JSON.stringify({BASE_URL:'/jobpilot/',PROD:true,DEV:false}), 'process.env.NODE_ENV':'"production"'}});
const bridge=await readFile(join(cwd,'../edge-autofill/runner-bridge/bridge.js'),'utf8');
const offset=bridge.indexOf('async function inspect(cmd) {');
if(offset<0)throw Error('Missing isolated bridge');
await writeFile(join(cwd,'dist/payload.mjs'),'export const inspectSource = '+JSON.stringify(bridge.slice(offset).trim())+';\nexport const deskSource = '+JSON.stringify(js.outputFiles[0].text)+';\n');
