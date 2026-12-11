import { sendMessage } from './api'
import type { Meets } from '../shared/api'

export interface WordRange {
	name: string
	range: Range
}

interface WordIndex {
	word: string,
	start: number
	end: number
}

/**
 * 不参与划词标记的标签：
 * - 非正文 / 嵌入内容：HEAD、SCRIPT、STYLE、IMG、SVG、CANVAS、VIDEO、AUDIO、OBJECT
 * - 代码与预格式化：PRE、CODE、SAMP、KBD、VAR
 * - 表单控件：FORM、FIELDSET、LEGEND、LABEL、INPUT、SELECT、TEXTAREA、BUTTON
 * - 链接与已有标记：A、MARK、INS、DEL
 * - 上下标与特殊排版：SUP、SUB、SMALL、BIG、CITE、CAPTION、SUMMARY
 */
const skipTags = new Set([
	'A',
	'AUDIO',
	'BIG',
	'BUTTON',
	'CANVAS',
	'CAPTION',
	'CITE',
	'CODE',
	'DEL',
	'FIELDSET',
	'FORM',
	'HEAD',
	'IMG',
	'INPUT',
	'INS',
	'KBD',
	'LABEL',
	'LEGEND',
	'MARK',
	'OBJECT',
	'PRE',
	'SAMP',
	'SCRIPT',
	'SELECT',
	'SMALL',
	'STYLE',
	'SUB',
	'SUMMARY',
	'SUP',
	'SVG',
	'TEXTAREA',
	'VAR',
	'VIDEO',
])

/**
 * 元素是否参与渲染。隐藏内容不标记：WebKit 会把隐藏内容里的 highlight
 * range 错误地绘制到可见文本上，表现为整行/相邻文字被染红（Safari 独有）。
 *
 * 注意 display: contents 的元素没有自己的盒模型，checkVisibility 会返回
 * false，但其子内容照常渲染（如用 <div style="display: contents"> 包裹正文
 * 的站点），不能据此跳过。
 */
function isRenderedElement(n: Element): boolean {
	if (typeof n.checkVisibility !== 'function') return true
	if (n.checkVisibility({ checkVisibilityCSS: true })) return true
	const style = getComputedStyle(n)
	return (
		style.display === 'contents' &&
		style.visibility !== 'hidden' &&
		style.getPropertyValue('content-visibility') !== 'hidden'
	)
}

export function getWordRanges(n: Node, s: Array<WordRange>): Array<WordRange> {
	if (n.nodeType == Node.ELEMENT_NODE) {
		if (skipTags.has(n.nodeName)) {
			return s
		}
		// 跳过插件自己的 UI（划词卡片、Tooltip 等）
		if ((n as Element).hasAttribute('data-metword-ui')) {
			return s
		}
		// 跳过页面显式声明不标记的内容（用普通元素 + data 属性，语义上比 <label> 更合适）
		if ((n as Element).hasAttribute('data-metword-skip')) {
			return s
		}
		// 折叠的 <details> 内容不渲染，整体跳过：checkVisibility 覆盖不到直接
		// 挂在 details 下的文本节点和 display: contents 包裹层，标记它们会
		// 产生隐藏 range（Safari 会把这些 range 错绘到可见文本上）。
		// <summary> 本身由 skipTags 跳过。
		if (n.nodeName === 'DETAILS' && !(n as HTMLDetailsElement).open) {
			return s
		}
		if (!isRenderedElement(n as Element)) {
			return s
		}
	}

	if (n.nodeType == Node.TEXT_NODE) {
		let wordIndexes = getWordIndexes(n.nodeValue!)
		wordIndexes.forEach((v: WordIndex) => {
			let range = document.createRange()
			range.setStart(n, v.start)
			range.setEnd(n, v.end)

			s.push({
				name: v.word,
				range: range
			})
		})
	}

	for (let c = n.firstChild; c != null; c = c.nextSibling) {
		s = getWordRanges(c, s)
	}

	return s
}

export function getWordIndexes(s: string): Array<WordIndex> {
	const indexes = new Array<WordIndex>()
	let inWord = false
	let start = 0
	let end = start
	for (let i = 0; i < s.length; i++) {
		let c = s[i]
		if (isWordCharacter(c) && inWord == false && (i == 0 || isWordDelimiter(s[i - 1]))) {
			inWord = true
			start = i
		}

		if (isWordDelimiter(c) && inWord == true) {
			inWord = false
			end = i
		}

		if (isWordCharacter(c) && i == s.length - 1 && inWord == true) {
			inWord = false
			end = s.length
		}

		if (!isWordCharacter(c)) {
			inWord = false
		}

		// at least 2 characters long
		if (end - start >= 2) {
			let word = s.slice(start, end).toLowerCase()
			let wordIndex = {
				word: word,
				start: start,
				end: end
			}
			indexes.push(wordIndex)

			// reset end
			end = start
		}

	}
	return indexes
}

/** 页面内已标记单词的 highlight 名称，与 style.css 中的 ::highlight() 对应 */
const HIGHLIGHT_NAME = "metword-times"

/** 每次 markWords 递增，避免旧请求返回后覆盖新结果 */
let markRun = 0

/**
 * 加载 meet times 并标记页面单词。
 *
 * 全量 map 缓存在 background；增删场景后由 mutation 增量就地更新，
 * 无需重新拉取。未登录或网络异常时保持页面原样。
 */
export async function markWords() {
	// 旧浏览器（Firefox < 140 等）没有 Highlight API，保持页面原样
	if (!("highlights" in CSS)) return

	const run = ++markRun
	let result = await sendMessage<Meets>({ action: "getMeets" })

	// 全量拉取期间应用了 mutation 增量时会返回 conflict，重试一次
	if (!result.ok && result.kind === "conflict") {
		result = await sendMessage<Meets>({ action: "getMeets" })
	}

	// 已有更新的 markWords 请求，丢弃本次结果
	if (run !== markRun) return
	if (!result.ok) return

	const ranges = getWordRanges(document.getRootNode(), [])
	applyHighlights(result.data, ranges)
}

function applyHighlights(meets: Meets, ranges: WordRange[]) {
	const marked = new Array<Range>()

	for (const r of ranges) {
		const times = meets[r.name]
		if (times == null || times <= 0) continue

		// 前 times 个字母着色；times 超过单词长度时整词着色
		const range = r.range.cloneRange()
		const length = Math.min(Math.floor(times), r.name.length)
		range.setEnd(r.range.startContainer, r.range.startOffset + length)
		marked.push(range)
	}

	try {
		if (marked.length == 0) {
			CSS.highlights.delete(HIGHLIGHT_NAME)
			return
		}

		const highlight = new Highlight()
		for (const range of marked) {
			highlight.add(range)
		}
		CSS.highlights.set(HIGHLIGHT_NAME, highlight)
	} catch (err) {
		// 旧版 Firefox 的 content script 访问 HighlightRegistry 可能抛权限错误
		console.warn('[metword] Highlight API unavailable', err)
	}
}

function isWordCharacter(s: string): boolean {
	let re = /^[a-zA-Z]$/
	return re.test(s)
}

function isWordDelimiter(s: string): boolean {
	let re = /^[\s.,!?;:'")(\]\[]$/
	return re.test(s)
}

const delimiter = /^[.!?。！？]$/
const close = /^[\s"'’”]$/
const chineseClose = /^[。！？]$/
const space = /^[\s]$/

// A 'good enough' algorithm that finds the sentence a selection resides in.
// It only relies on sentence delimiters, so periods like in 'Mellon C. Collie'
// may produce the wrong sentence. This is a known limitation kept for simplicity.
export function getSceneSentence(range: Range): string {
	let selectedText = ""
	if (range.startContainer == range.endContainer) {
		selectedText = range.startContainer.nodeValue!.slice(range.startOffset, range.endOffset)
	} else {
		selectedText = range.startContainer.nodeValue!.slice(range.startOffset) + range.endContainer.nodeValue!.slice(0, range.endOffset)
	}
	const word = paddingLeft + selectedText + paddingRight
	const parent = getEnclosingNode(range.startContainer)
	const text = getText(parent, "", range)
	let start = 0
	let end = text.length
	let found = false
	for (let i = 0; i < text.length; i++) {
		if (delimiter.test(text[i]) && found == false && (close.test(text[i + 1]) || chineseClose.test(text[i]))) {
			start = i + 1
		}
		for (let j = 0; j < word.length; j++) {
			if (text[i + j] != word[j]) {
				break
			}
			if (j == word.length - 1) {
				found = true
				i = i + j
			}
		}
		if (found == true && delimiter.test(text[i]) && (close.test(text[i + 1]) || chineseClose.test(text[i]))) {
			end = i + 1
			break
		}
	}

	return text.slice(start, end).trim()
}

const dropped = new Map<string, boolean>([
	["SCRIPT", true],
	["STYLE", true],
	["PRE", true],
	["SUP", true],
	["SUB", true],
])

const paddingSpace = new Map<string, boolean>([
	["BR", true],
])

// All block level elements, via
// https://developer.mozilla.org/en-US/docs/Web/HTML/Block-level_elements
function isBlockElement(n: Node): boolean {
	const elements = new Map<string, boolean>([
		["ADDRESS", true],
		["ARTICLE", true],
		["ASIDE", true],
		["BLOCKQUOTE", true],
		["DETAILS", true],
		["DIALOG", true],
		["DD", true],
		["DIV", true],
		["DL", true],
		["DT", true],
		["FIELDSET", true],
		["FIGCAPTION", true],
		["FIGURE", true],
		["FOOTER", true],
		["H1", true],
		["H2", true],
		["H3", true],
		["H4", true],
		["H5", true],
		["H6", true],
		["FORM", true],
		["HEADER", true],
		["HGROUP", true],
		["HR", true],
		["LI", true],
		["MAIN", true],
		["NAV", true],
		["OL", true],
		["P", true],
		["PRE", true],
		["SECTION", true],
		["TABLE", true],
		["UL", true],

	])
	return elements.get(n.nodeName) == true
}

function getEnclosingNode(n: Node): Node {
	let node = n.parentNode
	let fallback: Node = n
	while (node != null) {
		if (isBlockElement(node)) return node
		if (node.nodeType == Node.ELEMENT_NODE) {
			for (let c = node.firstChild; c != null; c = c.nextSibling) {
				if (c.nodeType == Node.TEXT_NODE && c.nodeValue!.match(`[,.!;?，。！；？]`)) {
					return node
				}
			}
			fallback = node
		}
		node = node.parentNode
	}
	// 没有块级祖先（例如直接挂在 body 下的 skip link）时退回到最上层元素；
	// 原实现会一路爬到 document 再对 null 取 nodeName，抛异常导致划词无反应。
	return fallback
}

// for highlighting and exact matching
const paddingLeft = "<xmet>"
const paddingRight = "</xmet>"

function getText(n: Node, text: string, range: Range): string {
	// assert: range.startContainer and range.endContainer are text nodes and are same node or siblings. 
	if (n == range.startContainer) {
		if (range.startContainer == range.endContainer) {
			const prefix = range.startContainer.nodeValue!.slice(0, range.startOffset)
			const selected = range.startContainer.nodeValue!.slice(range.startOffset, range.endOffset)
			const postfix = range.startContainer.nodeValue!.slice(range.endOffset)
			return text + prefix + paddingLeft + selected + paddingRight + postfix
		} else {
			const prefix = range.startContainer.nodeValue!.slice(0, range.startOffset)
			const selected = range.startContainer.nodeValue!.slice(range.startOffset)
			return text + prefix + paddingLeft + selected
		}
	}

	if (n == range.endContainer) {
		// n must not equal range.startContainer
		const selected = range.endContainer.nodeValue!.slice(0, range.endOffset)
		const postfix = range.endContainer.nodeValue!.slice(range.endOffset)
		return text + selected + paddingRight + postfix
	}

	if (n.nodeType == Node.TEXT_NODE) {
		return text + n.nodeValue
	}

	if (n.nodeType == Node.ELEMENT_NODE && dropped.get(n.nodeName) == true) {
		return text
	}

	for (let c = n.firstChild; c != null; c = c.nextSibling) {
		text = getText(c, text, range)
	}

	// post decorations
	if (n.nodeType == Node.ELEMENT_NODE && paddingSpace.get(n.nodeName) == true) {
		if (!space.test(text.slice(-1)))
			return text + " "
	}

	return text
}

export function getWord(selectedText: string): string {
	const re = /^([a-zA-Z]?[a-z]+|[A-Z]+)$/
	if (selectedText.match(re)) {
		return selectedText.toLowerCase()
	}
	return ""
}