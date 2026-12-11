import browser from 'webextension-polyfill'
import type { ApiResult } from '../shared/api'

function isApiResult(value: unknown): value is ApiResult<unknown> {
	return typeof value === 'object' && value !== null && 'ok' in value
}

/**
 * 向 background 发消息并拿到统一的 ApiResult。
 * 消息通道本身失败（background 重启、扩展更新等）按网络错误处理。
 */
export async function sendMessage<T>(message: unknown): Promise<ApiResult<T>> {
	try {
		const result: unknown = await browser.runtime.sendMessage(message)
		if (isApiResult(result)) return result as ApiResult<T>
		return { ok: false, kind: 'invalid' }
	} catch (err) {
		console.error('[metword] sendMessage failed', err)
		return { ok: false, kind: 'network' }
	}
}
