import { Fragment } from 'react'
import { Button, Tooltip } from '@fluentui/react-components'
import { DismissRegular } from '@fluentui/react-icons'
import type { SceneDto } from '../shared/api'
import { formatDateTime, isValidHTTPURL, sceneDomain, splitSceneText } from './scene'

const sceneTextClass = '[overflow-wrap:anywhere]'
const xmetClass = 'font-semibold'
const metaClass = 'ml-2 whitespace-nowrap'
const domainClass = 'mr-2 text-muted'
// inline-block + will-change: transform 让链接单独成层：卡片内容超出高度后
// TipBody 变成滚动容器，外层 PopoverSurface 带 filter: drop-shadow，Safari
// 在这种组合下不会重绘 hover 时的下划线（纯 inline 元素的 transform 不生效）。
const domainLinkClass =
	'inline-block will-change-transform text-inherit no-underline hover:underline'
// 桌面端 hover / 键盘聚焦时显示；无 hover 的设备固定弱化显示。
// Fluent Button 自带颜色是无层样式，这里用 important 工具类保留弱化色。
//
// Safari 重绘 bug：卡片内容超出高度后 TipBody 变成滚动容器，外层
// PopoverSurface 又带 filter: drop-shadow，Safari 在这种组合下不会重绘
// hover 时的 opacity / color 变化。will-change: transform 让按钮单独成层；
// transition-none! 关闭 Fluent Button 的 color 过渡（该过渡在 Safari 下也会
// 停在初始色），保证 hover 时图标以完整颜色重绘。
const forgetButtonClass =
	'will-change-transform transition-none! opacity-0 hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-30 text-faint! hover:text-[color:var(--colorNeutralForeground3Hover)]!'

/**
 * 场景文本：按 DTO 的 text + highlight_range 拼接 <xmet>。
 * 所有片段都用 React 文本节点渲染，不做 HTML 注入。
 */
export function SceneText({ scene, title }: { scene: SceneDto; title?: string }) {
	return (
		<span data-metword-skip className={sceneTextClass} title={title}>
			{splitSceneText(scene.text, scene.highlight_range).map((segment, index) =>
				segment.type === 'xmet' ? (
					<span key={index} className={xmetClass}>
						{segment.word}
					</span>
				) : (
					<Fragment key={index}>{segment.text}</Fragment>
				)
			)}
		</span>
	)
}

/**
 * 场景句子：文本（hover 显示创建时间）+ 站点域名 + 删除按钮。
 */
export function SceneSentence({
	scene,
	onDelete,
}: {
	scene: SceneDto
	onDelete: (id: number) => void
}) {
	const created = formatDateTime(scene.create_time)

	return (
		<>
			{/* 创建时间用原生 title 展示，不额外渲染 Tooltip */}
			<SceneText scene={scene} title={created} />
			<span className={metaClass}>
				{isValidHTTPURL(scene.url) && (
					<span className={domainClass}>
						(
						<a
							href={scene.url}
							title={scene.url}
							target="_blank"
							rel="noreferrer noopener"
							className={domainLinkClass}
						>
							{sceneDomain(scene.url)}
						</a>
						)
					</span>
				)}
				<Tooltip content="删除场景" relationship="label">
					<Button
						appearance="transparent"
						size="small"
						icon={<DismissRegular />}
						className={forgetButtonClass}
						aria-label="删除场景"
						onClick={() => onDelete(scene.id)}
					/>
				</Tooltip>
			</span>
		</>
	)
}
