import config from '../config'

export interface SceneDto {
	id: number
	url: string
	state: number
	/** 已去掉 <xmet> 标记的场景原始文本 */
	text: string
	/** 被标记单词在 text 中的 range，格式 "start,end"，左闭右开 */
	highlight_range: string
	create_time: string
	update_time: string
}

export interface MeetDto {
	id: number
	state: number
	times: number
	user_id: string
	create_time: string
	update_time: string
	version: number
	scenes?: SceneDto[]
}

export interface WordDto {
	id: number
	name: string
	is_headword: boolean
	state: number
	us_phonetic: string | null
	uk_phonetic: string | null
	us_speech: string | null
	uk_speech: string | null
	def_zh: string[]
	def_en: string[] | null
	wfs: string | null
	tags: string | null
	create_time: string
	update_time: string
	meets?: MeetDto[]
}

/** 单词名 -> 遇见次数 */
export type Meets = Record<string, number>

/**
 * mutation 响应中的 times 增量（UA >= 2.3.0）。
 * 插件用它就地更新标记 map，避免每次增删场景都全量重拉。
 */
export interface MeetTimesDelta {
	/** 受影响的词条名 -> 新的遇见次数（仅 times > 0） */
	times: Meets
	/** 受影响但已不再出现在标记 map 中的词条名 */
	removed: string[]
}

/** POST /api/scene 的增量响应 */
export interface SceneMutationDto extends MeetTimesDelta {
	scene: SceneDto
}

/** POST /api/meet/toggle 的增量响应 */
export interface ToggleMutationDto extends MeetTimesDelta {
	state: number
}

/**
 * 插件内部统一的接口结果。
 *
 * 不读取响应里的 message 文案：成败由 HTTP status 判断，业务数据是否为空/合法
 * 由各 action 单独校验，提示文案由前端根据错误类型生成。
 *
 * 服务端通过 HTTP status 触发对应错误类型：
 * - 400 bad_request、401 unauthorized、404 not_found、409 conflict
 * - 426 upgrade_required：扩展版本过低，卡片提示升级并给出 landing 页链接
 * - 503 maintenance：停机维护，卡片提示稍后重试
 * - 其它 5xx：server
 */
export type ApiErrorKind =
	| 'unauthorized'
	| 'bad_request'
	| 'not_found'
	| 'conflict'
	| 'upgrade_required'
	| 'maintenance'
	| 'server'
	| 'network'
	| 'invalid'

export type ApiResult<T> =
	| { ok: true; data: T }
	| { ok: false; kind: ApiErrorKind; status?: number }

export type PlayAudioLabel = 'us' | 'uk'

export function audioURL(label: PlayAudioLabel, name: string, id: number): string {
	const fileName = `${name}-${id}.mp3`
	return `${config.audioURL}/${label}/${fileName}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null
}

export function isSceneDto(value: unknown): value is SceneDto {
	return (
		isRecord(value) &&
		typeof value.id === 'number' &&
		typeof value.url === 'string' &&
		typeof value.text === 'string' &&
		typeof value.highlight_range === 'string' &&
		typeof value.create_time === 'string'
	)
}

function isSceneDtoArray(value: unknown): value is SceneDto[] {
	return Array.isArray(value) && value.every(isSceneDto)
}

export function isMeetDto(value: unknown): value is MeetDto {
	return (
		isRecord(value) &&
		typeof value.id === 'number' &&
		typeof value.state === 'number' &&
		typeof value.times === 'number' &&
		(value.scenes === undefined || isSceneDtoArray(value.scenes))
	)
}

export function isWordDto(value: unknown): value is WordDto {
	return (
		isRecord(value) &&
		typeof value.id === 'number' &&
		typeof value.name === 'string' &&
		Array.isArray(value.def_zh) &&
		value.def_zh.every((def) => typeof def === 'string') &&
		(value.meets === undefined ||
			(Array.isArray(value.meets) && value.meets.every(isMeetDto)))
	)
}

export function isMeets(value: unknown): value is Meets {
	return (
		isRecord(value) &&
		Object.values(value).every((times) => typeof times === 'number')
	)
}

export function isMeetTimesDelta(value: unknown): value is MeetTimesDelta {
	return (
		isRecord(value) &&
		isMeets(value.times) &&
		Array.isArray(value.removed) &&
		value.removed.every((name) => typeof name === 'string')
	)
}

export function isSceneMutationDto(value: unknown): value is SceneMutationDto {
	return isRecord(value) && isSceneDto(value.scene) && isMeetTimesDelta(value)
}

export function isToggleMutationDto(value: unknown): value is ToggleMutationDto {
	return isRecord(value) && typeof value.state === 'number' && isMeetTimesDelta(value)
}
