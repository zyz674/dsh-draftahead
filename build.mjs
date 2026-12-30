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
// Pin classic JSX transform so future .tsx files use React.createElement and never pull react/jsx-runtime.
const client = await build({
  ...shared,
  entryPoints: ['src/client/index.ts'],
  define: { __DRAFTAHEAD_VERSION__: JSON.stringify(manifest.version) },
  metafile: true,
  outfile: manifest.exports['./client'],
  platform: 'browser',
  format: 'cjs',
  jsx: 'transform',
  external: ['react'],
  banner: {
    js: `window.__ModuleLoader__.load({
  id: ${JSON.stringify(manifest.name)},
  factory(require) {
    const module = { exports: {} };
    const exports = module.exports;`,
  },
  footer: { js: 'return module.exports;\n  }\n});' },
})

for (const path of Object.keys(client.metafile.inputs)) {
  if (!/^src\/.+\.tsx?$/.test(path)) throw new Error('Unexpected Client input: ' + path)
}
