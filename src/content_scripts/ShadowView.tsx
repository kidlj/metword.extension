import { useCallback, useState, type CSSProperties, type ReactNode } from 'react'
import {
	FluentProvider,
	Portal,
	RendererProvider,
	createDOMRenderer,
	teamsLightTheme,
} from '@fluentui/react-components'
import tailwindCss from './tailwind.css?inline'

type GriffelRenderer = ReturnType<typeof createDOMRenderer>

/**
 * Griffel 的 style bucket 顺序（与 @griffel/core 的 styleBucketOrdering 一致），
 * 用于让 constructed stylesheet 的 adopt 顺序与 <style> 元素的插入顺序一致。
 */
const styleBucketOrder = [
	'r', 'd', 'l', 'v', 'w', 'f', 'i', 'h', 'a', 's', 'k', 't', 'm', 'c', 'x',
]

function bucketOrderOf(name: string): number {
	const index = (styleBucketOrder as readonly string[]).indexOf(name)
	return index === -1 ? styleBucketOrder.length : index
}

type AdoptedState = {
	/** 由 Griffel renderer 管理的 sheet（Tailwind + 组件样式） */
	base: CSSStyleSheet[]
	/** 其它 sheet（FluentProvider 的主题变量等） */
	extra: CSSStyleSheet[]
}

const adoptedStates = new WeakMap<Document | ShadowRoot, AdoptedState>()

type AdoptedStyles = {
	add(sheet: CSSStyleSheet): void
	remove(sheet: CSSStyleSheet): void
	setBase(sheets: CSSStyleSheet[]): void
}

/**
 * 维护目标（document / shadow root）的 adoptedStyleSheets。
 * 多个来源（renderer、主题标签）各自更新自己的部分，避免互相覆盖。
 */
function adoptedStylesFor(target: Document | ShadowRoot): AdoptedStyles {
	let state = adoptedStates.get(target)
	if (!state) {
		state = { base: [], extra: [] }
		adoptedStates.set(target, state)
	}
	const targetState = state

	function apply() {
		const managed = new Set([...targetState.base, ...targetState.extra])
		// 保留页面/其它扩展已有的 sheet
		const foreign = [...target.adoptedStyleSheets].filter((sheet) => !managed.has(sheet))
		target.adoptedStyleSheets = [...foreign, ...targetState.base, ...targetState.extra]
	}

	return {
		add(sheet) {
			targetState.extra.push(sheet)
			apply()
		},
		remove(sheet) {
			targetState.extra = targetState.extra.filter((item) => item !== sheet)
			apply()
		},
		setBase(sheets) {
			targetState.base = sheets
			apply()
		},
	}
}

type CssRuleEntry = string | [string, Record<string, unknown> | undefined]

type StyleSheetRecord = {
	sheet: CSSStyleSheet
	order: number
	priority: number
	condition: string
}

/**
 * 页面 CSP 带 style-src 时，Firefox 会拦截 content script 插入的 <style>
 * （Chrome 的隔离世界不受影响），卡片在该类页面上会完全失去样式
 * （Bugzilla 1267027）。这里把 Griffel 的规则写进 constructed stylesheet，
 * 再 adopt 到 document / shadow root：规则走 CSSOM，不经过 <style> 元素，
 * 因此不受页面 CSP 限制。
 */
function createCssomRenderer(
	adopted: AdoptedStyles,
	baseSheets: CSSStyleSheet[] = []
): GriffelRenderer {
	const renderer = createDOMRenderer()
	const insertedRules = new Set<string>()
	const records = new Map<string, StyleSheetRecord>()

	renderer.insertCSSRules = (cssRules) => {
		let addedSheet = false

		for (const [bucketName, entries] of Object.entries(
			cssRules as Record<string, CssRuleEntry[]>
		)) {
			if (!entries) continue

			for (const entry of entries) {
				const [rule, metadata] = typeof entry === 'string' ? [entry, undefined] : entry
				if (insertedRules.has(rule)) continue
				insertedRules.add(rule)

				const media = typeof metadata?.m === 'string' ? metadata.m : undefined
				const container = typeof metadata?.x === 'string' ? metadata.x : undefined
				const priority = Number(metadata?.p ?? 0) || 0
				const condition = media ?? container ?? ''
				const key = `${bucketName}\u0000${priority}\u0000${condition}`

				let record = records.get(key)
				if (!record) {
					record = {
						sheet: new CSSStyleSheet(),
						order: bucketOrderOf(bucketName),
						priority,
						condition,
					}
					records.set(key, record)
					addedSheet = true
				}

				// Griffel 把 @media / @container 条件放在 <style> 元素的属性上，
				// constructed sheet 没有对应属性，需要把条件包进规则本身。
				const cssText = media
					? `@media ${media}{${rule}}`
					: container
						? `@container ${container}{${rule}}`
						: rule
				try {
					record.sheet.insertRule(cssText, record.sheet.cssRules.length)
				} catch {
					// 浏览器前缀等非法规则，与 Griffel 的 safeInsertRule 一样忽略
				}
			}
		}

		if (!addedSheet) return

		const sheets = [...records.values()]
			.sort(
				(a, b) =>
					a.order - b.order ||
					a.priority - b.priority ||
					(a.condition < b.condition ? -1 : a.condition > b.condition ? 1 : 0)
			)
			.map((record) => record.sheet)

		adopted.setBase([...baseSheets, ...sheets])
	}

	return renderer
}

/**
 * FluentProvider 用 `<style>` 元素写主题 CSS 变量（tag.sheet.insertRule）。
 * 这里返回一个不插入文档的替代品：规则写进 constructed sheet，绕过 CSP。
 */
function createCspStyleTag(adopted: AdoptedStyles): HTMLStyleElement {
	const sheet = new CSSStyleSheet()
	adopted.add(sheet)
	const attributes = new Map<string, string>()

	return {
		nodeName: 'STYLE',
		get sheet() {
			return sheet
		},
		setAttribute(name: string, value: string) {
			attributes.set(name, String(value))
		},
		getAttribute(name: string) {
			return attributes.get(name) ?? null
		},
		remove() {
			adopted.remove(sheet)
		},
	} as unknown as HTMLStyleElement
}

function isStyleNode(node: Node): boolean {
	return (node as unknown as { nodeName?: string }).nodeName === 'STYLE'
}

type HeadFallback = {
	appendChild(node: Node): Node
	insertBefore(node: Node, ref: Node | null): Node
	querySelectorAll(selector: string): NodeListOf<Element>
}

/** targetDocument.head：吞掉 <style>（已改为 constructed sheet），其余节点落回真实 DOM */
function createHeadShim(fallback: HeadFallback): HTMLElement {
	return {
		appendChild(node: Node) {
			return isStyleNode(node) ? node : fallback.appendChild(node)
		},
		insertBefore(node: Node, ref: Node | null) {
			return isStyleNode(node) ? node : fallback.insertBefore(node, ref)
		},
		querySelectorAll(selector: string) {
			return fallback.querySelectorAll(selector)
		},
	} as unknown as HTMLElement
}

/**
 * 基于 shadow root 的 Document 替身，供 Griffel / FluentProvider 使用：
 * - head：吞掉 <style> 元素的 shim；
 * - body：shadow 内的 Portal 挂载点；
 * - 事件监听委托给真实 document（Tooltip/Popover 的 outside 逻辑）。
 */
function createShadowDocument(shadowRoot: ShadowRoot, body: HTMLElement): Document {
	// Firefox 的 content script 里 window 是 Xray wrapper：把方法取出来单独调用
	// （如 `const setTimerFn = win.setTimeout; setTimerFn(...)`）会抛
	// "'setTimeout' called on an object that does not implement interface Window"。
	// Fluent 的 useTooltipTimeout 正是这样调用 defaultView 的方法，
	// 因此这里返回一个把方法绑定到真实 window 的代理。
	const defaultView = new Proxy(window, {
		get(target, property) {
			const value = Reflect.get(target, property, target)
			return typeof value === 'function' ? value.bind(target) : value
		},
	}) as unknown as Window

	const adopted = adoptedStylesFor(shadowRoot)
	const head = createHeadShim(shadowRoot as unknown as HeadFallback)

	return new Proxy({} as Document, {
		get(_target, property: string | symbol) {
			switch (property) {
				case 'head':
					return head
				case 'body':
					return body
				case 'nodeType':
					return Node.DOCUMENT_NODE
				case 'createElement':
					return (tagName: string, options?: ElementCreationOptions) => {
						if (tagName.toLowerCase() === 'style') return createCspStyleTag(adopted)
						return document.createElement(tagName, options)
					}
				case 'createElementNS':
					return document.createElementNS.bind(document)
				case 'getElementById':
					return shadowRoot.getElementById.bind(shadowRoot)
				case 'querySelector':
					return shadowRoot.querySelector.bind(shadowRoot)
				case 'querySelectorAll':
					return shadowRoot.querySelectorAll.bind(shadowRoot)
				case 'addEventListener':
					return document.addEventListener.bind(document)
				case 'removeEventListener':
					return document.removeEventListener.bind(document)
				case 'defaultView':
					return defaultView
				case 'activeElement':
					return document.activeElement
				default:
					break
			}

			const shadowValue = Reflect.get(shadowRoot, property)
			if (shadowValue !== undefined) {
				return typeof shadowValue === 'function'
					? shadowValue.bind(shadowRoot)
					: shadowValue
			}

			const documentValue = Reflect.get(document, property)
			return typeof documentValue === 'function'
				? documentValue.bind(document)
				: documentValue
		},
	}) as unknown as Document
}

let pageDocument: Document | null = null
let pageRenderer: GriffelRenderer | null = null

/**
 * 页面（light DOM）版的 targetDocument：主题 <style> 同样改为 constructed
 * sheet，其余行为落回真实 document。
 */
function getPageDocument(): Document {
	if (pageDocument) return pageDocument

	const adopted = adoptedStylesFor(document)
	const head = createHeadShim(document.head as unknown as HeadFallback)
	const defaultView = new Proxy(window, {
		get(target, property) {
			const value = Reflect.get(target, property, target)
			return typeof value === 'function' ? value.bind(target) : value
		},
	}) as unknown as Window

	pageDocument = new Proxy({} as Document, {
		get(_target, property: string | symbol) {
			switch (property) {
				case 'head':
					return head
				case 'body':
					return document.body
				case 'nodeType':
					return Node.DOCUMENT_NODE
				case 'createElement':
					return (tagName: string, options?: ElementCreationOptions) => {
						if (tagName.toLowerCase() === 'style') return createCspStyleTag(adopted)
						return document.createElement(tagName, options)
					}
				case 'createElementNS':
					return document.createElementNS.bind(document)
				case 'defaultView':
					return defaultView
				default:
					break
			}

			const documentValue = Reflect.get(document, property)
			return typeof documentValue === 'function'
				? documentValue.bind(document)
				: documentValue
		},
	}) as unknown as Document

	return pageDocument
}

/** 页面 light DOM 里 Fluent 组件的 renderer（整个页面复用一份） */
export function getPageRenderer(): GriffelRenderer {
	if (!pageRenderer) {
		pageRenderer = createCssomRenderer(adoptedStylesFor(document))
	}
	return pageRenderer
}

/** 页面 light DOM 里 Fluent 组件的 targetDocument */
export function getPageTargetDocument(): Document {
	return getPageDocument()
}

const shadowRenderers = new WeakMap<ShadowRoot, GriffelRenderer>()

function getShadowRenderer(shadowRoot: ShadowRoot): GriffelRenderer {
	let renderer = shadowRenderers.get(shadowRoot)
	if (!renderer) {
		// Tailwind（卡片自定义样式）只生效在 shadow root 内，不改动宿主页面
		const tailwindSheet = new CSSStyleSheet()
		tailwindSheet.replaceSync(tailwindCss)
		renderer = createCssomRenderer(adoptedStylesFor(shadowRoot), [tailwindSheet])
		shadowRenderers.set(shadowRoot, renderer)
	}
	return renderer
}

type ShadowState = {
	mountNode: HTMLDivElement
	shadowDocument: Document
	renderer: GriffelRenderer
}

/**
 * Fluent UI v9 的样式（Griffel）和 Portal 默认都指向 document。这里把
 * 卡片内容渲染到 shadow root 内，并给 Griffel / FluentProvider 提供一个
 * 以 shadow root 为 head、以 shadow 内挂载点为 body 的 targetDocument，
 * 让样式、主题变量和 Tooltip 等 portal 都留在 shadow 内。
 */
export function ShadowView({ children }: { children: ReactNode }) {
	const [state, setState] = useState<ShadowState | null>(null)

	const hostRef = useCallback((host: HTMLDivElement | null) => {
		if (!host) return
		const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: 'open' })

		let mountNode = shadowRoot.querySelector<HTMLDivElement>('[data-metword-portal]')
		if (!mountNode) {
			mountNode = document.createElement('div')
			mountNode.setAttribute('data-metword-portal', 'true')
			shadowRoot.appendChild(mountNode)
		}

		const shadowDocument = createShadowDocument(shadowRoot, mountNode)
		setState({
			mountNode,
			shadowDocument,
			renderer: getShadowRenderer(shadowRoot),
		})
	}, [])

	return (
		<div ref={hostRef} data-metword-ui="true" style={hostStyle}>
			{state && (
				<RendererProvider renderer={state.renderer} targetDocument={state.shadowDocument}>
					<Portal mountNode={state.mountNode}>
						<FluentProvider theme={teamsLightTheme} targetDocument={state.shadowDocument}>
							{children}
						</FluentProvider>
					</Portal>
				</RendererProvider>
			)}
		</div>
	)
}

const hostStyle: CSSProperties = {
	display: 'block',
}
