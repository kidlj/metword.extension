import browser from "webextension-polyfill"
import config, { userAgent } from '../config'
import {
	type ApiErrorKind,
	type ApiResult,
	type MeetTimesDelta,
	type Meets,
	type SceneDto,
	type WordDto,
	isMeetTimesDelta,
	isMeets,
	isSceneDto,
	isSceneMutationDto,
	isToggleMutationDto,
	isWordDto,
} from '../shared/api'

const meetsStorageKey = "meets"
const meetsCachedAtKey = "meetsCachedAt"
/**
 * 全量 map 的最长复用时间。
 *
 * 增量只能覆盖当前插件发起的 mutation；Web 端等其他客户端的修改不会产生
 * 增量通知。超过该时间后的 mutation 放弃增量、改为全量刷新一次，
 * 避免本地 map 长期停留在旧状态。
 */
const meetsCacheTtlMs = 10 * 60 * 1000

const apiBaseURL = config.apiBaseURL.replace(/\/+$/, "")
const queryURL = `${apiBaseURL}/api/word`
const meetsURL = `${apiBaseURL}/api/meet/times`
const toggleKnownURL = `${apiBaseURL}/api/meet/toggle`
const sceneURL = `${apiBaseURL}/api/scene`

const homeURL = config.appURL

interface ExtensionMessage {
	action: string
	word?: string
	id?: number
	scene?: {
		id: number
		url: string
		text: string
	}
}

/**
 * 标记 map 缓存：
 * - cachedMeets 为 undefined 表示还没读过 storage，null 表示没有缓存；
 * - cacheGeneration 在清空缓存/应用 mutation 增量时变化，
 *   保证并发中的全量拉取不会用旧数据覆盖新缓存；
 * - 所有写缓存的操作都经过 cacheOperation 串行化。
 */
let cachedMeets: Meets | null | undefined
/** 全量 map 的写入时间；旧版本留下的缓存没有该值，按过期处理 */
let cachedMeetsAt = 0
let cacheGeneration = newGeneration()
let cacheOperation: Promise<unknown> = Promise.resolve()
/** 同一时间只允许一个全量拉取（多 tab/iframe 共享 background） */
let loadPromise: Promise<ApiResult<Meets>> | null = null
/** mutation 串行化：保证增量按服务端提交顺序应用 */
let mutationOperation: Promise<unknown> = Promise.resolve()

function newGeneration(): string {
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function withLock<T>(current: Promise<unknown>, work: () => Promise<T>) {
	const run = current.then(work, work)
	const next = run.then(
		() => undefined,
		() => undefined,
	)
	return { run, next }
}

function withCacheLock<T>(work: () => Promise<T>): Promise<T> {
	const { run, next } = withLock(cacheOperation, work)
	cacheOperation = next
	return run
}

function withMutationLock<T>(work: () => Promise<T>): Promise<T> {
	const { run, next } = withLock(mutationOperation, work)
	mutationOperation = next
	return run
}

browser.runtime.onMessage.addListener(async (message: unknown) => {
	const msg = message as ExtensionMessage
	switch (msg.action) {
		case "query":
			return await queryWord(msg.word ?? "")
		case "getMeets":
			return await getMeets()
		case "addScene": {
			const scene = msg.scene
			if (!scene) return { ok: false, kind: "invalid" }
			return await withMutationLock(() => addScene(scene))
		}
		case "forgetScene": {
			const id = msg.id
			if (typeof id !== "number") return { ok: false, kind: "invalid" }
			return await withMutationLock(() => forgetScene(id))
		}
		case "toggleKnown": {
			const id = msg.id
			if (typeof id !== "number") return { ok: false, kind: "invalid" }
			return await withMutationLock(() => toggleKnown(id))
		}
	}
})

async function addScene(scene: {
	id: number
	url: string
	text: string
}): Promise<ApiResult<SceneDto>> {
	const body = JSON.stringify({
		id: scene.id,
		url: scene.url,
		text: scene.text,
	})
	const result = await request(sceneURL, { method: "POST", body })
	if (!result.ok) return result

	// >= 2.3.0：返回 { scene, times, removed }，就地更新缓存
	if (isSceneMutationDto(result.data)) {
		await syncTimesDelta(result.data)
		return { ok: true, data: result.data.scene }
	}

	// 旧服务端没有增量：清空缓存，下次 getMeets 全量拉取
	if (!isSceneDto(result.data)) return { ok: false, kind: "invalid" }
	await purgeMeetsCache()
	return { ok: true, data: result.data }
}

async function toggleKnown(id: number): Promise<ApiResult<number>> {
	const result = await request(`${toggleKnownURL}?id=${id}`, { method: "POST" })
	if (!result.ok) return result

	// >= 2.3.0：返回 { state, times, removed }
	if (isToggleMutationDto(result.data)) {
		await syncTimesDelta(result.data)
		return { ok: true, data: result.data.state }
	}

	if (typeof result.data !== "number") return { ok: false, kind: "invalid" }
	await purgeMeetsCache()
	return { ok: true, data: result.data }
}

async function forgetScene(id: number): Promise<ApiResult<null>> {
	const result = await request(`${sceneURL}?id=${id}`, { method: "DELETE" })
	if (!result.ok) return result

	if (isMeetTimesDelta(result.data)) {
		await syncTimesDelta(result.data)
	} else {
		// 旧服务端没有增量：清空缓存，下次 getMeets 全量拉取
		await purgeMeetsCache()
	}
	return { ok: true, data: null }
}

async function queryWord(word: string): Promise<ApiResult<WordDto[]>> {
	const url = `${queryURL}?word=${encodeURIComponent(word)}`
	const result = await request(url, {})
	if (!result.ok) return result

	// 未找到定义时接口返回 200 + data: null。空/非法数据由前端提示。
	if (result.data == null) return { ok: true, data: [] }
	if (!Array.isArray(result.data) || !result.data.every(isWordDto)) {
		return { ok: false, kind: "invalid" }
	}

	return { ok: true, data: result.data }
}

/** 读取已完成的缓存；null 表示没有缓存。 */
async function loadStoredMeets(): Promise<Meets | null> {
	if (cachedMeets !== undefined) return cachedMeets

	const generation = cacheGeneration
	const store = await browser.storage.local.get([meetsStorageKey, meetsCachedAtKey])
	// 读取期间缓存被清空：这次读到的是旧数据，丢弃
	if (generation !== cacheGeneration) return null

	const value = store[meetsStorageKey]
	if (cachedMeets === undefined) {
		cachedMeets = isMeets(value) ? value : null
		const cachedAt = store[meetsCachedAtKey]
		cachedMeetsAt = typeof cachedAt === "number" ? cachedAt : 0
	}
	return cachedMeets
}

function getMeets(): Promise<ApiResult<Meets>> {
	if (!loadPromise) {
		loadPromise = loadMeets().finally(() => {
			loadPromise = null
		})
	}
	return loadPromise
}

/**
 * 全量拉取标记 map。
 *
 * 拉取期间如果应用了 mutation 增量，本次结果可能已经过期：
 * 有完整缓存时直接返回最新缓存，否则重新拉取。
 */
async function loadMeets(): Promise<ApiResult<Meets>> {
	const cached = await loadStoredMeets()
	if (cached) return { ok: true, data: cached }

	for (let attempt = 0; attempt < 3; attempt += 1) {
		const started = cacheGeneration
		const result = await request(meetsURL, {})
		if (!result.ok) return result
		if (!isMeets(result.data)) return { ok: false, kind: "invalid" }

		const saved = await saveFullMeets(result.data, started)
		if (saved.ok) return saved

		// 期间已有完整缓存（增量会基于它应用），直接返回最新缓存
		const latest = await loadStoredMeets()
		if (latest) return { ok: true, data: latest }
	}

	return { ok: false, kind: "conflict" }
}

async function saveFullMeets(meets: Meets, generation: string): Promise<ApiResult<Meets>> {
	return withCacheLock(async () => {
		if (generation !== cacheGeneration) return { ok: false, kind: "conflict" }

		const cachedAt = Date.now()
		cachedMeets = meets
		cachedMeetsAt = cachedAt
		try {
			await browser.storage.local.set({
				[meetsStorageKey]: meets,
				[meetsCachedAtKey]: cachedAt,
			})
		} catch (err) {
			// 超出 storage 配额等情况下仍可使用内存缓存
			console.warn("[metword] failed to cache meets", err)
		}
		return { ok: true, data: meets }
	})
}

/** 缓存是否超过复用期限；没有缓存时返回 false（下次 getMeets 会全量拉取）。 */
async function isMeetsCacheStale(): Promise<boolean> {
	const current = await loadStoredMeets()
	if (!current) return false
	return Date.now() - cachedMeetsAt > meetsCacheTtlMs
}

/**
 * 应用 mutation 增量。
 *
 * 缓存太旧（或来自没有时间戳的旧版本）时改为清空缓存，下次 getMeets
 * 全量刷新，避免 Web 端等其他客户端的修改一直无法同步。
 */
async function syncTimesDelta(delta: MeetTimesDelta) {
	if (await isMeetsCacheStale()) {
		await purgeMeetsCache()
		return
	}
	await applyTimesDelta(delta)
}

/** 把 mutation 增量合并进缓存；没有完整缓存时只作废进行中的全量拉取。 */
async function applyTimesDelta(delta: MeetTimesDelta) {
	// 先等正在进行的全量拉取落地，避免增量被稍后返回的旧数据覆盖
	if (loadPromise) await loadPromise.catch(() => undefined)

	await withCacheLock(async () => {
		// 无论能否合并，都让并发中的全量拉取结果失效
		cacheGeneration = newGeneration()

		const current = await loadStoredMeets()
		if (!current) return

		const next = { ...current }
		for (const [name, times] of Object.entries(delta.times)) {
			next[name] = times
		}
		for (const name of delta.removed) {
			delete next[name]
		}

		cachedMeets = next
		try {
			await browser.storage.local.set({ [meetsStorageKey]: next })
		} catch (err) {
			console.warn("[metword] failed to cache meets", err)
		}
	})
}

async function purgeMeetsCache() {
	await withCacheLock(async () => {
		cacheGeneration = newGeneration()
		cachedMeets = null
		cachedMeetsAt = 0
		try {
			await browser.storage.local.remove([meetsStorageKey, meetsCachedAtKey])
		} catch (err) {
			console.warn("[metword] failed to clear meets cache", err)
		}
	})
}

function errorKindForStatus(status: number): ApiErrorKind {
	if (status === 401) return "unauthorized"
	if (status === 400) return "bad_request"
	if (status === 404) return "not_found"
	if (status === 409) return "conflict"
	// 426 Upgrade Required：服务端要求客户端升级
	if (status === 426) return "upgrade_required"
	// 503 Service Unavailable：停机维护
	if (status === 503) return "maintenance"
	if (status >= 500) return "server"
	return "invalid"
}

/**
 * 统一的接口请求。
 *
 * 成败只看 HTTP status；2xx 时再校验响应封装 `{ success: true, data }`。
 * 不读取 `message` 字段，避免把服务端文案直接当 UI 错误信息。
 *
 * 登录态只使用 httpOnly 会话 cookie。已发布插件不发送 cookie 的根因
 * 是 fetch 没有设置 credentials：Firefox 对带 host permission 的插件请求
 * 不会自动携带跨站 cookie；显式传 credentials: 'include' 后即可携带会话。
 */
async function request(url: string, init: RequestInit): Promise<ApiResult<unknown>> {
	const headers = new Headers(init.headers)
	headers.set("Accept", "application/json")
	headers.set("X-UA", userAgent)
	if (init.body !== undefined) {
		headers.set("Content-Type", "application/json")
	}

	let res: Response
	try {
		res = await fetch(url, {
			...init,
			headers,
			// 携带 httpOnly 会话 cookie（见函数注释）
			credentials: "include",
			cache: "no-store",
		})
	} catch (err) {
		console.error("[metword] request failed", url, err)
		return { ok: false, kind: "network" }
	}

	if (!res.ok) {
		return { ok: false, kind: errorKindForStatus(res.status), status: res.status }
	}

	let body: unknown
	try {
		body = await res.json()
	} catch {
		return { ok: false, kind: "invalid" }
	}

	if (
		typeof body !== "object" ||
		body === null ||
		(body as { success?: unknown }).success !== true
	) {
		return { ok: false, kind: "invalid" }
	}

	return { ok: true, data: (body as { data?: unknown }).data ?? null }
}

// MV3 是 browser.action，MV2 是 browser.browserAction
const action = browser.action ?? browser.browserAction

action.onClicked.addListener(async () => {
	try {
		await browser.tabs.create({
			url: homeURL
		})
	} catch (e) {
		console.log("Unsupported Tab")
	}
})
