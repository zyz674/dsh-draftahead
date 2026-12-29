// Zero-DOM-mutation Mode A (empty box) & Mode B (multi-line draft tail) ghost mirror measurement.
// Uses structural DOM types so all 3 caret measurement tiers and Safe Hide thresholds are unit-testable in Node.

export type RectLike = {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export type ComputedStyleLike = {
  readonly paddingTop: string
  readonly paddingBottom?: string
  readonly paddingLeft: string
  readonly paddingRight: string
  readonly fontFamily: string
  readonly fontSize: string
  readonly fontWeight: string
  readonly lineHeight: string
  readonly letterSpacing: string
  readonly wordSpacing: string
  readonly tabSize?: string
  readonly direction?: string
  readonly textAlign?: string
}

export type NodeLike = {
  readonly nodeType: number
  readonly nodeName?: string
  readonly data?: string
  readonly parentNode: NodeLike | null
  readonly nextSibling: NodeLike | null
  readonly childNodes: ArrayLike<NodeLike>
}

export type ElementLike = NodeLike & {
  readonly tagName?: string
  readonly isConnected: boolean
  readonly clientWidth: number
  readonly clientHeight: number
  readonly ownerDocument: DocumentLike | null
  contains(node: NodeLike | null): boolean
  getBoundingClientRect(): RectLike
  querySelector?(selector: string): ElementLike | null
  getAttribute?(name: string): string | null
  hasAttribute?(name: string): boolean
}

export type RangeLike = {
  setStart(node: NodeLike, offset: number): void
  setEnd(node: NodeLike, offset: number): void
  collapse(toStart?: boolean): void
  getClientRects(): ArrayLike<RectLike>
  toString(): string
}

export type SelectionLike = {
  readonly isCollapsed: boolean
  readonly anchorNode: NodeLike | null
  readonly anchorOffset: number
}

export type WindowLike = {
  getSelection(): SelectionLike | null
  getComputedStyle(el: ElementLike): ComputedStyleLike
}

export type DocumentLike = {
  readonly defaultView: WindowLike | null
  createRange(): RangeLike
}

export type CaretRect = {
  readonly left: number
  readonly top: number
  readonly height: number
  readonly tier: 1 | 2 | 3
}

export type GhostGeometry = {
  readonly mode: 'empty' | 'draft'
  readonly clipTop: number
  readonly clipLeft: number
  readonly clipWidth: number
  readonly clipHeight: number
  readonly textTop: number
  readonly textLeft: number
  readonly textWidth: number
  readonly textMaxHeight: number
  readonly textIndent: number
  readonly fontFamily: string
  readonly fontSize: string
  readonly fontWeight: string
  readonly lineHeight: string
  readonly letterSpacing: string
  readonly wordSpacing: string
  readonly tabSize: string
  readonly direction: 'ltr' | 'rtl'
  readonly textAlign: string
}

const NODE_ELEMENT = 1
const NODE_TEXT = 3

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HR',
  'TABLE',
])

const NON_EMPTY_VOID_TAGS = new Set(['IMG', 'SVG', 'CANVAS', 'VIDEO', 'INPUT', 'TEXTAREA', 'BUTTON'])

export function parsePx(value: string | undefined): number {
  if (!value) return 0
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : 0
}

function getTagName(node: NodeLike): string {
  const el = node as Partial<ElementLike>
  return (el.tagName ?? node.nodeName ?? '').toUpperCase()
}

function isElementNode(node: NodeLike | null | undefined): node is ElementLike {
  return Boolean(node && node.nodeType === NODE_ELEMENT)
}

function containsNode(root: ElementLike, target: NodeLike | null): boolean {
  if (!target) return false
  if (target === root) return true
  if (typeof root.contains === 'function') {
    try {
      return root.contains(target)
    } catch {
      // Fallback to parent chain traversal for lightweight mocks.
    }
  }
  let curr: NodeLike | null = target
  while (curr) {
    if (curr === root) return true
    curr = curr.parentNode
  }
  return false
}

function isTrailingContentEmpty(node: NodeLike, state: { brCount: number }): boolean {
  if (node.nodeType === NODE_TEXT) {
    return (node.data?.length ?? 0) === 0
  }
  if (!isElementNode(node)) return true

  const tag = getTagName(node)
  if (tag === 'BR') {
    state.brCount += 1
    return state.brCount <= 1
  }
  if (BLOCK_TAGS.has(tag) || NON_EMPTY_VOID_TAGS.has(tag)) {
    return false
  }
  if (node.getAttribute?.('contenteditable') === 'false' || node.hasAttribute?.('data-lexical-decorator')) {
    return false
  }

  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i]
    if (child && !isTrailingContentEmpty(child, state)) return false
  }
  return true
}

/**
 * Verifies with zero DOM mutation that `sel` is collapsed inside `editorEl`
 * and nothing meaningful (text, subsequent block, chip, or >1 trailing BR) follows it.
 */
export function isCaretCollapsedAtEditorEnd(
  editorEl: ElementLike | null,
  sel: SelectionLike | null,
): boolean {
  if (!editorEl || !editorEl.isConnected || !sel || !sel.isCollapsed || !sel.anchorNode) {
    return false
  }
  if (!containsNode(editorEl, sel.anchorNode)) {
    return false
  }

  const state = { brCount: 0 }
  const anchor = sel.anchorNode

  if (anchor.nodeType === NODE_TEXT) {
    const len = anchor.data?.length ?? 0
    if (sel.anchorOffset < len) return false
  } else if (isElementNode(anchor)) {
    for (let i = sel.anchorOffset; i < anchor.childNodes.length; i++) {
      const child = anchor.childNodes[i]
      if (child && !isTrailingContentEmpty(child, state)) return false
    }
  }

  let curr: NodeLike | null = anchor
  while (curr && curr !== editorEl) {
    let sibling = curr.nextSibling
    while (sibling) {
      if (!isTrailingContentEmpty(sibling, state)) return false
      sibling = sibling.nextSibling
    }
    curr = curr.parentNode
  }

  // Secondary check using a read-only tail Range when supported.
  const doc = editorEl.ownerDocument
  if (doc && typeof doc.createRange === 'function') {
    try {
      const tailRange = doc.createRange()
      tailRange.setStart(anchor, sel.anchorOffset)
      tailRange.setEnd(editorEl, editorEl.childNodes.length)
      if (tailRange.toString().length > 0) return false
    } catch {
      return false
    }
  }

  return true
}

function lastValidRect(rects: ArrayLike<RectLike> | null | undefined): RectLike | null {
  if (!rects || rects.length === 0) return null
  for (let i = rects.length - 1; i >= 0; i--) {
    const rect = rects[i]
    if (
      rect &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.right) &&
      Number.isFinite(rect.top) &&
      Number.isFinite(rect.height) &&
      rect.height > 0
    ) {
      return rect
    }
  }
  return null
}

function findContainingBlock(editorEl: ElementLike, anchorNode: NodeLike): ElementLike {
  let curr: NodeLike | null = anchorNode
  while (curr && curr !== editorEl) {
    if (isElementNode(curr) && BLOCK_TAGS.has(getTagName(curr))) {
      return curr
    }
    curr = curr.parentNode
  }
  return editorEl
}

function findRightmostPrecedingText(node: NodeLike): NodeLike | null {
  if (node.nodeType === NODE_TEXT) {
    return (node.data?.length ?? 0) > 0 ? node : null
  }
  if (!isElementNode(node)) return null
  if (getTagName(node) === 'BR') return null
  for (let i = node.childNodes.length - 1; i >= 0; i--) {
    const child = node.childNodes[i]
    if (!child) continue
    if (isElementNode(child) && getTagName(child) === 'BR') return null
    const found = findRightmostPrecedingText(child)
    if (found) return found
  }
  return null
}

function lastCodePointRangeStart(text: string, endOffset: number): number {
  let prevOffset = Math.max(0, endOffset - 1)
  if (prevOffset > 0) {
    const low = text.charCodeAt(prevOffset)
    const high = text.charCodeAt(prevOffset - 1)
    if (low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff) {
      prevOffset -= 1
    }
  }
  return prevOffset
}

export function resolveComputedLineHeightPx(style: ComputedStyleLike): number {
  const lh = parsePx(style.lineHeight)
  if (lh > 0) return lh
  const fs = parsePx(style.fontSize)
  return fs > 0 ? fs * 1.4 : 20
}

/**
 * 3-tier read-only caret measurement (01 §7.1):
 *   1. collapsedRange.getClientRects() last non-zero-height rect
 *   2. Last Unicode code point [prevOffset, anchorOffset] (surrogate-pair safe) -> { left: rect.right, top, height }
 *   3. Empty line block content-box origin (or placeholder <br> rect inside block) -> { left, top, height }
 */
export function measureCaretRect(
  editorEl: ElementLike,
  sel: SelectionLike,
  computedLineHeight: number,
  win: WindowLike,
): CaretRect | null {
  const doc = editorEl.ownerDocument
  if (!doc || !sel.anchorNode) return null

  // Tier 1: collapsed Range client rect.
  try {
    const collapsed = doc.createRange()
    collapsed.setStart(sel.anchorNode, sel.anchorOffset)
    collapsed.collapse(true)
    const rect = lastValidRect(collapsed.getClientRects())
    if (rect) {
      return { left: rect.left, top: rect.top, height: rect.height, tier: 1 }
    }
  } catch {
    // Fall through to Tier 2.
  }

  // Tier 2: measure last code point in Text node (UTF-16 surrogate pair safe).
  let textNode: NodeLike | null = null
  let textEndOffset = 0
  if (sel.anchorNode.nodeType === NODE_TEXT && sel.anchorOffset > 0) {
    textNode = sel.anchorNode
    textEndOffset = sel.anchorOffset
  } else if (isElementNode(sel.anchorNode) && sel.anchorOffset > 0) {
    const prevChild = sel.anchorNode.childNodes[sel.anchorOffset - 1]
    if (prevChild) {
      const candidate = findRightmostPrecedingText(prevChild)
      if (candidate && candidate.data) {
        textNode = candidate
        textEndOffset = candidate.data.length
      }
    }
  }

  if (textNode && textEndOffset > 0) {
    const text = textNode.data ?? ''
    const prevOffset = lastCodePointRangeStart(text, Math.min(textEndOffset, text.length))
    try {
      const charRange = doc.createRange()
      charRange.setStart(textNode, prevOffset)
      charRange.setEnd(textNode, Math.min(textEndOffset, text.length))
      const rect = lastValidRect(charRange.getClientRects())
      if (rect) {
        return { left: rect.right, top: rect.top, height: rect.height, tier: 2 }
      }
    } catch {
      // Fall through to Tier 3.
    }
  }

  // Tier 3: empty line (e.g. Shift+Enter <p><br></p> or trailing <br> line break).
  const blockEl = findContainingBlock(editorEl, sel.anchorNode)
  const blockRect = blockEl.getBoundingClientRect()
  const blockStyle = win.getComputedStyle(blockEl)
  const blockPadLeft = parsePx(blockStyle.paddingLeft)
  const blockPadTop = parsePx(blockStyle.paddingTop)
  const blockLeft = blockRect.left + blockPadLeft

  if (isElementNode(sel.anchorNode)) {
    const atNode = sel.anchorNode.childNodes[sel.anchorOffset]
    if (isElementNode(atNode) && getTagName(atNode) === 'BR') {
      const brRect = atNode.getBoundingClientRect()
      if (Number.isFinite(brRect.top) && Number.isFinite(brRect.height) && brRect.height > 0) {
        return { left: blockLeft, top: brRect.top, height: brRect.height, tier: 3 }
      }
    }
  }

  if (
    Number.isFinite(blockLeft) &&
    Number.isFinite(blockRect.top) &&
    Number.isFinite(computedLineHeight) &&
    computedLineHeight > 0
  ) {
    return {
      left: blockLeft,
      top: blockRect.top + blockPadTop,
      height: computedLineHeight,
      tier: 3,
    }
  }

  return null
}

/** Mode A: empty-box next-message ghost geometry. */
export function measureEmptyGhostGeometry(
  overlayEl: ElementLike | null,
  editorEl: ElementLike | null,
  scrollEl: ElementLike | null,
): GhostGeometry | null {
  if (!overlayEl || !editorEl || !scrollEl) return null
  if (!overlayEl.isConnected || !editorEl.isConnected || !scrollEl.isConnected) return null
  if (
    editorEl.clientWidth <= 0 ||
    editorEl.clientHeight <= 0 ||
    scrollEl.clientWidth <= 0 ||
    scrollEl.clientHeight <= 0
  ) {
    return null
  }

  const overlayRect = overlayEl.getBoundingClientRect()
  const scrollRect = scrollEl.getBoundingClientRect()
  const editorRect = editorEl.getBoundingClientRect()
  if (scrollRect.width <= 0 || scrollRect.height <= 0 || editorRect.width <= 0 || editorRect.height <= 0) {
    return null
  }

  const win = overlayEl.ownerDocument?.defaultView
  if (!win) return null

  const editorStyle = win.getComputedStyle(editorEl)
  const padTop = parsePx(editorStyle.paddingTop)
  const padLeft = parsePx(editorStyle.paddingLeft)
  const padRight = parsePx(editorStyle.paddingRight)

  const firstBlock = editorEl.querySelector?.('p, div') ?? null
  const firstRect = firstBlock && firstBlock.isConnected ? firstBlock.getBoundingClientRect() : null
  const useBlock = firstRect !== null && firstRect.width > 0 && firstRect.height > 0
  const originTop = useBlock ? firstRect.top : editorRect.top + padTop
  const originLeft = useBlock ? firstRect.left : editorRect.left + padLeft
  const typoStyle = useBlock && firstBlock ? win.getComputedStyle(firstBlock) : editorStyle

  const textWidth = Math.max(0, editorEl.clientWidth - padLeft - padRight)
  if (textWidth <= 0) return null

  const scrollStyle = win.getComputedStyle(scrollEl)
  const scrollPadBottom = parsePx(scrollStyle.paddingBottom)
  const lineHeightPx = resolveComputedLineHeightPx(typoStyle)
  const textTop = originTop - scrollRect.top
  const availableHeight = Math.max(lineHeightPx, scrollRect.height - scrollPadBottom - textTop)
  const fullVisibleLines = Math.max(1, Math.floor((availableHeight + 2) / lineHeightPx))
  const textMaxHeight = Math.round(fullVisibleLines * lineHeightPx * 100) / 100

  return {
    mode: 'empty',
    clipTop: scrollRect.top - overlayRect.top,
    clipLeft: scrollRect.left - overlayRect.left,
    clipWidth: scrollRect.width,
    clipHeight: scrollRect.height,
    textTop,
    textLeft: originLeft - scrollRect.left,
    textWidth,
    textMaxHeight,
    textIndent: 0,
    fontFamily: typoStyle.fontFamily || editorStyle.fontFamily,
    fontSize: typoStyle.fontSize || editorStyle.fontSize,
    fontWeight: typoStyle.fontWeight || editorStyle.fontWeight,
    lineHeight: typoStyle.lineHeight || editorStyle.lineHeight,
    letterSpacing: typoStyle.letterSpacing || editorStyle.letterSpacing,
    wordSpacing: typoStyle.wordSpacing || editorStyle.wordSpacing,
    tabSize: typoStyle.tabSize || editorStyle.tabSize || '4',
    direction: typoStyle.direction === 'rtl' ? 'rtl' : 'ltr',
    textAlign: typoStyle.textAlign || editorStyle.textAlign || 'start',
  }
}

/**
 * Mode B: multi-line draft continuation mirror geometry with 3-tier read-only caret measurement,
 * `text-indent` first-line continuation, and strict Safe Hide thresholds (01 §7.1).
 */
export function measureDraftGhostGeometry(
  overlayEl: ElementLike | null,
  editorEl: ElementLike | null,
  scrollEl: ElementLike | null,
): GhostGeometry | null {
  if (!overlayEl || !editorEl || !scrollEl) return null
  if (!overlayEl.isConnected || !editorEl.isConnected || !scrollEl.isConnected) return null
  if (
    editorEl.clientWidth <= 0 ||
    editorEl.clientHeight <= 0 ||
    scrollEl.clientWidth <= 0 ||
    scrollEl.clientHeight <= 0
  ) {
    return null
  }

  const win = overlayEl.ownerDocument?.defaultView
  if (!win) return null

  const sel = win.getSelection()
  if (!isCaretCollapsedAtEditorEnd(editorEl, sel) || !sel || !sel.anchorNode) {
    return null
  }

  const overlayRect = overlayEl.getBoundingClientRect()
  const scrollRect = scrollEl.getBoundingClientRect()
  const editorRect = editorEl.getBoundingClientRect()
  if (scrollRect.width <= 0 || scrollRect.height <= 0 || editorRect.width <= 0 || editorRect.height <= 0) {
    return null
  }

  const editorStyle = win.getComputedStyle(editorEl)
  const padLeft = parsePx(editorStyle.paddingLeft)
  const padRight = parsePx(editorStyle.paddingRight)
  const contentWidth = Math.max(0, editorEl.clientWidth - padLeft - padRight)
  if (contentWidth <= 0) return null

  const blockEl = findContainingBlock(editorEl, sel.anchorNode)
  const typoStyle = blockEl !== editorEl ? win.getComputedStyle(blockEl) : editorStyle
  const lineHeightPx = resolveComputedLineHeightPx(typoStyle)
  if (!Number.isFinite(lineHeightPx) || lineHeightPx <= 0) return null

  const caret = measureCaretRect(editorEl, sel, lineHeightPx, win)
  if (!caret) return null

  const contentLeft = editorRect.left + padLeft

  // Safe Hide thresholds (01 §7.1): hide immediately on any out-of-bounds or invalid measurement.
  if (
    !Number.isFinite(caret.left) ||
    !Number.isFinite(caret.top) ||
    !Number.isFinite(caret.height) ||
    caret.height <= 0
  ) {
    return null
  }
  if (caret.top < scrollRect.top - 2 || caret.top + caret.height > scrollRect.bottom + 2) {
    return null
  }
  if (caret.left < scrollRect.left - 2 || caret.left > scrollRect.right + 2) {
    return null
  }
  if (caret.height < 0.5 * lineHeightPx || caret.height > 2.5 * lineHeightPx) {
    return null
  }
  if (caret.left < contentLeft - 1) {
    return null
  }

  const verticalAdjust = caret.height < lineHeightPx ? (lineHeightPx - caret.height) / 2 : 0
  const textTop = caret.top - verticalAdjust - scrollRect.top
  const textLeft = contentLeft - scrollRect.left
  const textIndent = Math.max(0, caret.left - contentLeft)
  const scrollStyle = win.getComputedStyle(scrollEl)
  const scrollPadBottom = parsePx(scrollStyle.paddingBottom)
  const availableHeight = Math.max(lineHeightPx, scrollRect.height - scrollPadBottom - textTop)
  const fullVisibleLines = Math.max(1, Math.floor((availableHeight + 2) / lineHeightPx))
  const textMaxHeight = Math.round(fullVisibleLines * lineHeightPx * 100) / 100

  return {
    mode: 'draft',
    clipTop: scrollRect.top - overlayRect.top,
    clipLeft: scrollRect.left - overlayRect.left,
    clipWidth: scrollRect.width,
    clipHeight: scrollRect.height,
    textTop,
    textLeft,
    textWidth: contentWidth,
    textMaxHeight,
    textIndent,
    fontFamily: typoStyle.fontFamily || editorStyle.fontFamily,
    fontSize: typoStyle.fontSize || editorStyle.fontSize,
    fontWeight: typoStyle.fontWeight || editorStyle.fontWeight,
    lineHeight: typoStyle.lineHeight || editorStyle.lineHeight,
    letterSpacing: typoStyle.letterSpacing || editorStyle.letterSpacing,
    wordSpacing: typoStyle.wordSpacing || editorStyle.wordSpacing,
    tabSize: typoStyle.tabSize || editorStyle.tabSize || '4',
    direction: typoStyle.direction === 'rtl' ? 'rtl' : 'ltr',
    textAlign: typoStyle.textAlign || editorStyle.textAlign || 'start',
  }
}
