import type { SceneDto } from '../shared/api'

export type SceneTextSegment =
	| { type: 'text'; text: string }
	| { type: 'xmet'; word: string }

/** 解析 "start,end"；格式非法或空区间返回 null */
export function parseHighlightRange(range: string): [number, number] | null {
	const match = /^(\d+),(\d+)$/.exec(range)
	if (!match) return null

	const start = Number(match[1])
	const end = Number(match[2])
	if (end <= start) return null

	return [start, end]
}

/**
 * 按 highlight_range 把场景文本拆成普通文本段与高亮单词段。
 * 文本段保持原始内容，由 React 用文本节点渲染（自动转义），不做 HTML 拼接。
 */
export function splitSceneText(text: string, highlightRange: string): SceneTextSegment[] {
	const range = parseHighlightRange(highlightRange)
	if (!range || range[1] > text.length) {
		return text ? [{ type: 'text', text }] : []
	}

	const [start, end] = range
	const segments: SceneTextSegment[] = []
	if (start > 0) segments.push({ type: 'text', text: text.slice(0, start) })
	segments.push({ type: 'xmet', word: text.slice(start, end) })
	if (end < text.length) segments.push({ type: 'text', text: text.slice(end) })

	return segments
}

/** 校验是否为合法 http/https URL */
export function isValidHTTPURL(input: string): boolean {
	const raw = input.trim()
	let url: URL
	try {
		url = new URL(raw)
	} catch {
		return false
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
	if (!url.hostname) return false
	return true
}

/** 场景域名：合法 URL 取 hostname，否则原样返回（兼容历史数据） */
export function sceneDomain(url: string): string {
	if (!isValidHTTPURL(url)) return url
	try {
		return new URL(url).hostname
	} catch {
		return url
	}
}

/** 场景创建时间（浏览器本地时区），格式 YYYY/MM/DD HH:mm */
export function formatDateTime(value: string): string {
	const date = new Date(value)
	if (isNaN(date.getTime())) return ''

	return new Intl.DateTimeFormat('zh-CN', {
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
	}).format(date)
}

export function sceneCreateTime(scene: SceneDto): string {
	return formatDateTime(scene.create_time)
}
