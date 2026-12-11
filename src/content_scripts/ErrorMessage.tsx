import type { ReactNode } from 'react'
import { Link } from '@fluentui/react-components'
import config from '../config'
import type { ApiErrorKind } from '../shared/api'

/** 接口错误 */
export type UiError = ApiErrorKind

/**
 * 根据错误类型生成提示文案。
 * 不使用 dangerouslySetInnerHTML：登录链接以 React 节点渲染。
 */
export function errorContent(error: UiError, notFoundMessage: string): ReactNode {
	switch (error) {
		case 'unauthorized':
			return (
				<>
					使用本功能需要
					<Link href={config.signInURL} target="_blank" rel="noreferrer noopener">
						登录
					</Link>
					。登录后请刷新本页面。
				</>
			)
		case 'not_found':
			return notFoundMessage
		case 'bad_request':
			return '不支持的操作。'
		case 'conflict':
			return '操作冲突，请重试。'
		case 'maintenance':
			return '服务器维护中，请稍后重试。'
		case 'upgrade_required':
			return (
				<>
					当前扩展版本过低，请
					<Link href={config.upgradeURL} target="_blank" rel="noreferrer noopener">
						升级扩展
					</Link>
					后重试。
				</>
			)
		case 'server':
			return '服务器错误，请稍后重试。'
		case 'network':
			return '网络异常，请检查网络连接。'
		case 'invalid':
		default:
			return '数据异常，请稍后重试。'
	}
}

/**
 * 错误信息：简单的 flex 行布局，不使用 MessageBar，也不提供关闭操作。
 */
export default function ErrorMessage({
	error,
	notFoundMessage = '未找到对应的数据。',
}: {
	error: UiError
	notFoundMessage?: string
}) {
	return (
		<div className="flex w-full flex-row items-center">
			<span>{errorContent(error, notFoundMessage)}</span>
		</div>
	)
}
