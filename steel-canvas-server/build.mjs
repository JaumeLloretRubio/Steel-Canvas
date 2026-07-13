// Fase 2 — bundle CJS para empaquetar con @yao-pkg/pkg.
// Los addons nativos quedan external: no pueden ir en el snapshot pkg; se
// distribuye node_modules/node-datachannel junto al exe (bajo pkg el loader
// usa node-datachannel/polyfill — @roamhq/wrtc crashea dentro de pkg).
//
//   node build.mjs
//   npx @yao-pkg/pkg dist/steel-server.cjs --targets node24-win-x64 --output dist/steel-server.exe
//   zip: steel-server.exe + node_modules/node-datachannel
import { build } from 'esbuild';

await build({
    entryPoints: ['src/index.ts'],
    outfile: 'dist/steel-server.cjs',
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['@roamhq/wrtc', 'node-datachannel'],
    banner: {
        // import.meta.url no existe en CJS — wrtcLoader lo usa fuera de pkg
        js: 'const importMetaUrl = require("url").pathToFileURL(__filename).href;'
    },
    define: { 'import.meta.url': 'importMetaUrl' },
    logLevel: 'info'
});
