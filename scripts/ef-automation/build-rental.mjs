import {createRequire} from 'node:module';
const require=createRequire(new URL('../../web/package.json',import.meta.url));
require('esbuild').buildSync({entryPoints:[new URL('../../web/src/admin/domain-logic/components/energyOps/rentalCsv.ts',import.meta.url).pathname.replace(/^\/(.:)/,'$1')],bundle:true,platform:'node',format:'esm',outfile:new URL('./rental-csv.generated.mjs',import.meta.url).pathname.replace(/^\/(.:)/,'$1')});
