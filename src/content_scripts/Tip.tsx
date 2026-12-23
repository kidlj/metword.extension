import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import {
	FluentProvider,
	Popover,
	PopoverSurface,
	RendererProvider,
	teamsLightTheme,
} from '@fluentui/react-components'
import type { ApiErrorKind, WordDto } from '../shared/api'
import { sendMessage } from './api'
import ErrorMessage from './ErrorMessage'
import HeadWord from './HeadWord'
import { ShadowView, getPageRenderer, getPageTargetDocument } from './ShadowView'

// Safari（WebKit）在“滚动容器 + 祖先 filter: drop-shadow”的组合下不会重绘滚动
// 内容里的样式变化（hover、focus、图标切换等），而 Fluent PopoverSurface 默认用
// filter: drop-shadow 画阴影，弹框内容超高出现滚动后就会复现。这里改用等价的
// box-shadow（同 shadow16 token）并关掉 filter，从整体上避开该 bug。
const surfaceStyle: CSSProperties = {
	width: '520px',
	maxWidth: 'calc(100vw - 16px)',
	boxSizing: 'border-box',
	padding: 0,
	filter: 'none',
	boxShadow:
		'0 0 2px var(--colorNeutralShadowAmbient), 0 8px 16px var(--colorNeutralShadowKey)',
}

function TipBody({
	maxHeight,
	children,
}: {
	maxHeight: number
	children: ReactNode
}) {
	return (
		// 滚动放在 shadow 内部，避免 PopoverSurface 的 overflow 裁剪 withArrow 箭头
		<div
			className="flex flex-col gap-y-5 overflow-y-auto box-border p-5"
			style={{ maxHeight }}
		>
			{children}
		</div>
	)
}

function LoadingMessage() {
	return (
		<div className="text-sm leading-[1.4em] text-[color:var(--colorNeutralForeground2)]">
			加载中…
		</div>
	)
}

/** 卡片固定最大高度；超出后在 shadow 内部滚动 */
const MAX_POPOVER_HEIGHT = 400

/**
 * 用固定最大高度判断弹框方向，避免加载态高度小、完成态高度大导致翻转。
 * 内容超过最大高度时在卡片内部滚动。
 */
function getLayout(anchorRect: DOMRect): {
	position: 'below' | 'above'
	maxHeight: number
} {
	const margin = 12
	const arrowGap = 10
	const spaceBelow = window.innerHeight - anchorRect.bottom - margin
	const spaceAbove = anchorRect.top - margin
	const required = MAX_POPOVER_HEIGHT + arrowGap

	const fitsBelow = spaceBelow >= required
	const fitsAbove = spaceAbove >= required
	const position: 'below' | 'above' = fitsBelow
		? 'below'
		: fitsAbove
			? 'above'
			: spaceBelow >= spaceAbove
				? 'below'
				: 'above'

	// 正常使用固定最大高度；两侧都放不下时按较大一侧收缩
	const sideSpace = position === 'below' ? spaceBelow : spaceAbove
	return {
		position,
		maxHeight: Math.max(100, Math.min(MAX_POPOVER_HEIGHT, sideSpace - arrowGap)),
	}
}

type QueryState =
	| { status: 'loading' }
	| { status: 'error'; kind: ApiErrorKind }
	| { status: 'ready'; words: WordDto[] }

/**
 * 划词卡片：Fluent Popover 负责弹层定位；ShadowView 内的 Fluent 组件
 * 通过 shadow root 的 renderer/targetDocument 渲染，页面与卡片样式隔离。
 */
export default function Tip({
	word,
	sceneText,
	anchorRect,
}: {
	word: string
	sceneText: string
	anchorRect: DOMRect
}) {
	const [state, setState] = useState<QueryState>({ status: 'loading' })

	const layout = useMemo(() => getLayout(anchorRect), [anchorRect])

	// 选区不是 DOM 元素，交给 Popover 的 positioning.target 作为虚拟锚点
	const target = useMemo(
		() => ({
			getBoundingClientRect: () => anchorRect,
		}),
		[anchorRect]
	)

	useEffect(() => {
		let cancelled = false
		setState({ status: 'loading' })

		void sendMessage<WordDto[]>({ action: 'query', word }).then((result) => {
			if (cancelled) return

			if (!result.ok) {
				setState({ status: 'error', kind: result.kind })
				return
			}
			if (!Array.isArray(result.data)) {
				setState({ status: 'error', kind: 'invalid' })
				return
			}
			if (result.data.length === 0) {
				setState({ status: 'error', kind: 'not_found' })
				return
			}

			setState({ status: 'ready', words: result.data })
		})

		return () => {
			cancelled = true
		}
	}, [word])

	// PopoverSurface 在页面 light DOM 里，也要走 CSP 安全的 renderer
	// （Firefox 会拦截 content script 插入到页面的 <style>）
	const pageDocument = getPageTargetDocument()

	return (
		<RendererProvider renderer={getPageRenderer()} targetDocument={pageDocument}>
			<FluentProvider theme={teamsLightTheme} targetDocument={pageDocument}>
				<Popover
					open
					withArrow
					// 不抢占页面焦点，避免划词后选区/滚动位置变化
					unstable_disableAutoFocus
					positioning={{
						target,
						position: layout.position,
						align: 'start',
					}}
					// 不再处理 onOpenChange：双击选词尾随的 click 会被当成 outside click
					// 导致弹层刚渲染就被关闭；关闭统一交给 App 的外部 mousedown / Escape
				>
					<PopoverSurface
						style={surfaceStyle}
						role="dialog"
						aria-label={`${word} 释义`}
					>
						<ShadowView>
							<TipBody maxHeight={layout.maxHeight}>
								{state.status === 'loading' && <LoadingMessage />}
								{state.status === 'error' && (
									<ErrorMessage
										error={state.kind}
										notFoundMessage="未找到定义。"
									/>
								)}
								{state.status === 'ready' &&
									state.words.map((w) => (
										<HeadWord key={w.id} word={w} sceneText={sceneText} />
									))}
							</TipBody>
						</ShadowView>
					</PopoverSurface>
				</Popover>
			</FluentProvider>
		</RendererProvider>
	)
}
