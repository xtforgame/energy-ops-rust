import {build} from '../../web/node_modules/esbuild/lib/main.js';
import fs from 'node:fs/promises';
await build({entryPoints:['scripts/ef-automation/invoice-merge.mjs'],bundle:true,format:'esm',platform:'neutral',mainFields:['module','main'],minify:true,outfile:'scripts/ef-automation/invoice-merge.generated.mjs'});
await fs.copyFile('scripts/ef-automation/invoice-merge.generated.mjs','web/src/admin/domain-logic/components/energyOps/invoice-merge.generated.mjs');

