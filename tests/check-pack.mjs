import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const packages = JSON.parse(await readFile(process.argv[2], 'utf8'))
assert.equal(packages.length, 1)
const [pkg] = packages
assert.equal(pkg.filename, `dsh-draftahead-${version}.tgz`)
const allowed = [
  'package.json', 'LICENSE', 'README.md', 'README.zh-CN.md', 'THIRD_PARTY_NOTICES.md',
  'cordis.patch.yml', 'dist/host.js', 'dist/client.js',
]
assert.deepEqual(pkg.files.map(file => file.path).sort(), allowed.sort())
for (const file of pkg.files) assert.ok(file.size > 0, file.path)
console.log(pkg.filename, allowed)
