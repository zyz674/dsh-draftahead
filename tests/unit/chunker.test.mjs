import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { countEffectiveGraphemes, extractNextChunk } from '../../src/shared/chunker.ts'

test('partial acceptance keeps leading space and one semantic word after a Chinese connector', () => {
  for (const connector of '的了和与在把先再请并将') {
    const prefix = ' \n\t' + connector + '检查，'
    assert.equal(extractNextChunk(prefix + '后续详细说明'), prefix)
  }
  assert.equal(extractNextChunk('的代码质量和潜在问题'), '的代码')
  assert.equal(extractNextChunk('和React，继续检查'), '和React，')
  assert.equal(extractNextChunk('  useEffect, then verify', 'en'), '  useEffect,')
  assert.equal(extractNextChunk('  useEffect里的依赖项'), '  useEffect')
  for (const mark of ['，', '。', '：', '、', '？！', ',', '.', ':']) {
    assert.equal(extractNextChunk('检查' + mark + '后续详细说明'), '检查' + mark)
  }
})

test('the last three graphemes join the chunk, empty and symbol-only input stay safe', () => {
  assert.equal(extractNextChunk(''), '')
  assert.equal(extractNextChunk(' \n\t　'), '')
  assert.equal(extractNextChunk('……'), '……')
  assert.equal(extractNextChunk('检查，代码。'), '检查，代码。')
  assert.equal(extractNextChunk('检查，代码质量'), '检查，')
  assert.equal(extractNextChunk('检查，👨‍👩‍👧‍👦🇨🇳👍🏻'), '检查，👨‍👩‍👧‍👦🇨🇳👍🏻')
  assert.equal(extractNextChunk(' 👩‍💻，继续验证结果'), ' 👩‍💻，')
  const original = ' 请检查，useEffect 里的👩🏽‍💻代码。然后再验证。'
  let consumed = 0
  while (consumed < original.length) {
    const part = extractNextChunk(original.slice(consumed))
    assert.ok(part.length && original.startsWith(part, consumed))
    assert.doesNotMatch(part, /[\uD800-\uDFFF]/u)
    consumed += part.length
  }
  assert.equal(consumed, original.length)
})

test('effective draft length counts non-whitespace grapheme clusters, including ZWJ and combining marks', () => {
  assert.equal(countEffectiveGraphemes(''), 0)
  assert.equal(countEffectiveGraphemes('\t \r\n　\u00a0'), 0)
  assert.equal(countEffectiveGraphemes(' \n👩🏽‍💻 e\u0301 '), 2)
  assert.equal(countEffectiveGraphemes('🇨🇳 你👍🏻'), 3)
})

test('chunker runs alone in a browser bundle without imports, Zod or a segmentation library', async () => {
  const result = await build({
    entryPoints: ['src/shared/chunker.ts'], platform: 'browser', globalName: 'chunker',
    bundle: true, write: false, metafile: true,
  })
  assert.deepEqual(Object.keys(result.metafile.inputs), ['src/shared/chunker.ts'])
  assert.deepEqual(Object.values(result.metafile.outputs)[0].imports, [])
  const source = result.outputFiles[0].text
  assert.doesNotMatch(source, /zod|require\(/i)
  const api = runInNewContext(source + '\nchunker')
  assert.equal(api.countEffectiveGraphemes('👩🏽‍💻 e\u0301 测'), 3)
  assert.equal(api.extractNextChunk('请检查，继续验证结果'), '请检查，')
})
