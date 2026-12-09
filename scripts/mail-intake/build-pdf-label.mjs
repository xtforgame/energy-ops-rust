import {build} from '../../web/node_modules/esbuild/lib/main.js';
await build({entryPoints:[new URL('./pdf-station-label.mjs',import.meta.url).pathname.replace(/^\/(.:\/)/,'$1')],bundle:true,platform:'node',format:'esm',target:'node22',minify:true,outfile:new URL('./pdf-station-label.generated.mjs',import.meta.url).pathname.replace(/^\/(.:\/)/,'$1'),legalComments:'inline'});
