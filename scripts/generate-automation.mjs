// Bundle browser rules into the downloadable Node scanner. No runtime npm install required.
import {build} from 'vite';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=f=>readFileSync(f,'utf8');
const result=await build({
  configFile:false,logLevel:'error',
  plugins:[{
    name:'scanner-rules',
    resolveId(id){if(id.endsWith('scanner-entry'))return id;},
    load(id){
      if(id.endsWith('scanner-entry'))return `
        export {scoreJob,detectRemoteScope,italyRemoteEligibility} from './src/lib/scoring';
        export {isRelevantTitle,classifyHimalayasRestrictions,classifyJobicyGeo} from './src/lib/sourceRules';
        export {scanHimalayas} from './scripts/himalayas.mjs';
        export {scheduledEmployerUrl} from './src/lib/verifiedEmployerLinks';
        export {usableScheduledSnapshot} from './src/lib/scheduledFeed';
        export {posting,applicationBoardKey,applicationPortalKey} from './src/lib/posting';
        export {vacancyListingUrl} from './src/lib/jobLinks';
        export {filterLinkedIn} from './scripts/linkedin-filter.mjs';
        export {resolveBoardDestinations, inspectBoardPage, inspectPublicListing} from './scripts/board-destinations.mjs';
        export {enrichLinkedInMatches} from './scripts/linkedin-destinations.mjs';
        export {fetchLinkedInAlertJobs,linkedInConfigFromEnv} from './public/automation/linkedin-alerts.mjs';
      `;
      if(id.endsWith('/linkedin-alerts.mjs')){
        // Only include the importer, never execute its standalone diagnostic CLI.
        return read(id).split('async function cli()')[0].replace("import { pathToFileURL } from 'node:url';",'');
      }
    }
  }],
  build:{write:false,target:'node22',minify:false,lib:{entry:'scanner-entry',formats:['iife'],name:'rules'}}
});
const code=(Array.isArray(result)?result[0]:result).output[0].code;
const files={
  'public/automation/scan.mjs':read('scripts/scan-template.mjs').replace('// GENERATED_RULES',()=> '// Generated with pnpm generate:automation. Edit scripts/scan-template.mjs and src/lib.\n'+code),
  'public/automation/job-scan.yml':read('.github/workflows/job-scan.yml')
};
for(const [file,body] of Object.entries(files)){
  if(process.argv.includes('--check'))assert(read(file)===body,'Run pnpm generate:automation for '+file);
  else writeFileSync(file,body);
}
