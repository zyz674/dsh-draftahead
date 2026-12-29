import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'

const manifest = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'))
const shared = { bundle: true, target: 'es2022' }

await build({
  ...shared,
  entryPoints: ['src/host/index.ts'],
  outfile: manifest.exports['.'],
  platform: 'node',
  format: 'esm',
})

// Keep CommonJS bindings inside the factory. DSH supplies require and its React.
await build({
  ...shared,
  entryPoints: ['src/client/index.ts'],
  outfile: manifest.exports['./client'],
  platform: 'browser',
  format: 'cjs',
  external: ['react'],
  banner: {
    js: `window.__ModuleLoader__.load({
  id: ${JSON.stringify(manifest.name)},
  factory(require) {
    const module = { exports: {} };`,
  },
  footer: { js: 'return module.exports;\n  }\n});' },
})
