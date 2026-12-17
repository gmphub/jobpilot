import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const panel = readFileSync('src/components/AtsPanel.tsx', 'utf8');
const studio = readFileSync('src/pages/CVStudio.tsx', 'utf8');

assert.match(studio, /<AtsPanel cv=\{auditCv\} autoRun\s*\/>/,
  'the CV library must request an automatic audit when its panel opens');
assert.match(panel, /autoRun\?: boolean/,
  'AtsPanel must expose the opt-in auto-run mode');
assert.match(panel, /if \(!autoRun \|\| !cv \|\| autoRunStarted\.current\) return;/,
  'automatic audit must run once per opened CV panel');
assert.match(panel, /autoRunStarted\.current = true;\s*void check\(\);/,
  'opening Audit CV must invoke the actual PDF check');
assert.match(panel, /const \{ blob, reason \} = await downloadCv\(cv\);/,
  'the audit must inspect the real stored PDF bytes');
assert.match(panel, /setAudit\(await auditPdfBytes\(await blob\.arrayBuffer\(\), posting\)\);/,
  'the parsed PDF audit result must be rendered');
assert.match(panel, /autoRun && audit \? 'Run audit again'/,
  'the panel must offer an explicit rerun after the automatic audit');

console.log('Audit CV button checks passed: opening the panel starts the real PDF audit once.');
