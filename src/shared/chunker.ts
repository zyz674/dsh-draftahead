const graphemes = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })
const connectors = /^[的了和与在把先再请并将]$/u
const punctuation = /^[，。：、？！；,.:?!;…]+$/u

export function countEffectiveGraphemes(text: string): number {
  let count = 0
  for (const { segment } of graphemes.segment(text)) {
    if (/\S/u.test(segment)) count++
  }
  return count
}

export function extractNextChunk(ghostText: string, locale = 'zh-CN'): string {
  if (!/\S/u.test(ghostText)) return ''
  const words = new Intl.Segmenter(locale, { granularity: 'word' })
  let end = 0
  let joinNext = false
  for (const { segment, index, isWordLike } of words.segment(ghostText)) {
    if (!end) {
      // Keep leading separators. A leading emoji is itself a complete unit.
      if (!isWordLike && !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) continue
      joinNext = connectors.test(segment)
    } else {
      if (!(joinNext && isWordLike) && !punctuation.test(segment)) break
      joinNext = false
    }
    end = index + segment.length
  }
  if (!end) return ghostText
  let tail = 0
  for (const _ of graphemes.segment(ghostText.slice(end))) {
    if (++tail > 3) return ghostText.slice(0, end)
  }
  return ghostText
}
