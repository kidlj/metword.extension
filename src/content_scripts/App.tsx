import { createRoot, type Root } from 'react-dom/client'
import Tip from './Tip'
import { getSceneSentence, getWord, markWords } from './lib'

// 等待客户端渲染的 DOM 就绪
const waitDuration = 1000

let root: Root | null = null
let rootDiv: HTMLElement | null = null

async function start() {
	document.addEventListener('mouseup', show)
	document.addEventListener('mousedown', onMouseDown)
	document.addEventListener('keydown', onKeyDown)
	// 展开/收起 <details> 后重新标记：展开的内容需要补标，
	// 收起后要移除隐藏内容里的 range（Safari 会把它们错绘到可见文本上）
	document.addEventListener('toggle', onToggle, true)

	// 不阻塞划词交互；标记失败时保持页面原样
	void markWords()
}

function onToggle(event: Event) {
	const target = event.target as Element | null
	if (target?.nodeName === 'DETAILS') {
		void markWords()
	}
}

/** 由 WXT content script 入口调用 */
export function mount() {
	setTimeout(start, waitDuration)
}

function ensureRoot(): Root {
	if (!rootDiv) {
		rootDiv = document.createElement('div')
		rootDiv.setAttribute('data-metword-ui', 'true')
		document.body.appendChild(rootDiv)
		root = createRoot(rootDiv)
	}
	return root!
}

function dismiss() {
	if (root) {
		root.unmount()
		root = null
	}
	if (rootDiv) {
		rootDiv.remove()
		rootDiv = null
	}
}

/** 是否位于插件自己的 UI（Popover、按钮、Tooltip 等）内 */
function isInsideMetwordUI(node: Node | null): boolean {
	if (!node) return false
	const element =
		node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
	return element?.closest('[data-metword-ui]') != null
}

function show(event: MouseEvent) {
	// 点击插件 UI 时不重新触发查询
	if (isInsideMetwordUI(event.target as Node | null)) return

	const selection = window.getSelection()
	if (selection == null) return
	if (selection.isCollapsed) return
	if (selection.type != 'Range') return
	if (selection.rangeCount != 1) return

	// 不处理插件自身 UI 内的选择
	if (isInsideMetwordUI(selection.anchorNode)) {
		return
	}

	const range = selection.getRangeAt(0)
	if (range.collapsed) return

	const selectText = selection.toString().trim()
	const word = getWord(selectText)
	if (word == '') return

	if (
		range.startContainer.nodeType != Node.TEXT_NODE ||
		range.endContainer.nodeType != Node.TEXT_NODE
	) {
		console.log('Selection not supported: range startContainer or endContainer is not text node')
		return
	}

	const sceneText = getSceneSentence(range)
	const anchorRect = range.getBoundingClientRect()
	const tipRoot = ensureRoot()

	tipRoot.render(
		<Tip word={word} sceneText={sceneText} anchorRect={anchorRect} />
	)
}

function onMouseDown(event: MouseEvent) {
	// 点击插件 UI（Popover、按钮、链接、Tooltip 等）时不关闭
	if (isInsideMetwordUI(event.target as Node | null)) {
		return
	}
	dismiss()
}

function onKeyDown(event: KeyboardEvent) {
	if (event.key === 'Escape') {
		dismiss()
	}
}
