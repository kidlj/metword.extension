import { useState } from 'react'
import { Button, Tooltip } from '@fluentui/react-components'
import {
	AddRegular,
	AlertOffRegular,
	AlertRegular,
	Speaker124Regular,
} from '@fluentui/react-icons'
import { audioURL, isSceneDto, type SceneDto, type WordDto } from '../shared/api'
import { sendMessage } from './api'
import ErrorMessage, { type UiError } from './ErrorMessage'
import { markWords } from './lib'
import { SceneSentence } from './SceneSentence'

const STATUS_KNOWN = 10

const headIcon = 'size-[18px]'
const phoneticIcon = 'size-3.5'

/** 发音按钮后的提示：页面安全策略（CSP）拦截了音频 */
function AudioBlockedHint() {
	return (
		<span
			role="status"
			className="text-xs leading-[1.4em] text-[color:var(--colorNeutralForeground3)]"
		>
			页面安全策略限制音频播放
		</span>
	)
}

/**
 * 划词卡片：图标操作、发音、释义、标记次数与场景列表。
 * 场景按接口返回顺序展示（create_time 倒序），新增场景插入到最前面。
 */
export default function HeadWord({ word, sceneText }: { word: WordDto; sceneText: string }) {
	const meet = word.meets?.[0]
	const [times, setTimes] = useState(meet?.times ?? 0)
	const [scenes, setScenes] = useState<SceneDto[]>(meet?.scenes ?? [])
	const [met, setMet] = useState(false)
	const [known, setKnown] = useState(meet?.state === STATUS_KNOWN)
	const [error, setError] = useState<UiError | null>(null)
	/** 上一次点击的发音按钮是否被页面 CSP 拦截 */
	const [blockedAudio, setBlockedAudio] = useState<'us' | 'uk' | null>(null)

	const addTitle = times === 0 ? '加入生词本' : '+1'

	async function addScene() {
		setError(null)
		const result = await sendMessage<SceneDto>({
			action: 'addScene',
			scene: {
				id: word.id,
				url: window.location.href,
				text: sceneText,
			},
		})
		if (!result.ok) {
			setError(result.kind)
			return
		}
		if (!isSceneDto(result.data)) {
			setError('invalid')
			return
		}

		// 接口按 create_time 倒序返回，新增场景插到最前面
		setScenes((prev) => [result.data, ...prev])
		setTimes((prev) => prev + 1)
		setMet(true)

		await markWords()
	}

	async function toggleKnown() {
		setError(null)
		const result = await sendMessage<number>({
			action: 'toggleKnown',
			id: word.id,
		})
		if (!result.ok) {
			setError(result.kind)
			return
		}
		if (typeof result.data !== 'number') {
			setError('invalid')
			return
		}

		setKnown(result.data === STATUS_KNOWN)
		await markWords()
	}

	async function forgetScene(id: number) {
		setError(null)
		const result = await sendMessage<null>({
			action: 'forgetScene',
			id,
		})
		if (!result.ok) {
			setError(result.kind)
			return
		}

		setScenes((prev) => prev.filter((scene) => scene.id !== id))
		setTimes((prev) => Math.max(0, prev - 1))
		await markWords()
	}

	async function playAudio(label: 'us' | 'uk') {
		setBlockedAudio(null)
		const url = audioURL(label, word.name, word.id)
		let blockedByCsp = false

		// 页面 CSP 的 media-src/default-src 会拦截 new Audio() 的加载。
		// Firefox 的 content script 不豁免页面 CSP（Chrome 不受影响），
		// 此时 play() 只会 reject，需要通过 violation 事件区分具体原因。
		const onViolation = (event: SecurityPolicyViolationEvent) => {
			if (!event.blockedURI.startsWith(url)) return
			if (
				!event.violatedDirective.startsWith('media-src') &&
				!event.violatedDirective.startsWith('default-src')
			) {
				return
			}
			blockedByCsp = true
		}

		document.addEventListener('securitypolicyviolation', onViolation, true)
		try {
			await new Audio(url).play()
		} catch (err) {
			// violation 事件可能晚于 play() 的 rejection 派发
			for (let i = 0; i < 5 && !blockedByCsp; i++) {
				await new Promise((resolve) => setTimeout(resolve, 20))
			}
			if (blockedByCsp) {
				setBlockedAudio(label)
			} else {
				// 自动播放受限、网络等其它失败：只在控制台记录，不展示错误
				console.error('[metword] failed to play pronunciation', err)
			}
		} finally {
			document.removeEventListener('securitypolicyviolation', onViolation, true)
		}
	}

	// 操作出错时用错误信息替换整个卡片内容
	if (error) {
		return <ErrorMessage error={error} />
	}

	return (
		<div className="flex flex-col items-start gap-y-[1em] text-sm">
			<div className="flex flex-row items-end justify-start gap-[30px]">
				{/* 插件会跳过 data-metword-skip 内的文本，避免再次标记自己 */}
				<h2
					className="m-0 max-w-full text-[42px] font-thin leading-[1em] [overflow-wrap:anywhere]"
					lang="en"
				>
					<span data-metword-skip>{word.name}</span>
				</h2>
				<div className="flex flex-row gap-[20px]">
					{met || known ? (
						// 已加入后只保留 disabled 状态，不套 Tooltip，避免点击瞬间已打开的
						// Tooltip 原地切换成“已加入生词本”再关闭
						<Button
							appearance="transparent"
							size="small"
							icon={<AddRegular className={headIcon} />}
							disabled
							aria-label="已加入生词本"
						/>
					) : (
						<Tooltip content={addTitle} relationship="description">
							<Button
								appearance="transparent"
								size="small"
								icon={<AddRegular className={headIcon} />}
								aria-label={times > 0 ? '再标记一次' : '加入生词本'}
								onClick={addScene}
							/>
						</Tooltip>
					)}
					{times > 0 && (
						<Tooltip
							content={known ? '标记为学习中' : '标记为已掌握'}
							relationship="label"
						>
							<Button
								appearance="transparent"
								size="small"
								icon={
									known ? (
										<AlertOffRegular className={headIcon} />
									) : (
										<AlertRegular className={headIcon} />
									)
								}
								aria-label={known ? '标记为学习中' : '标记为已掌握'}
								onClick={toggleKnown}
							/>
						</Tooltip>
					)}
				</div>
			</div>
			<div className="flex flex-col">
				{word.us_phonetic && (
					<div className="flex flex-row items-center justify-start gap-x-[1em] leading-[1.4em]">
						<span>US</span>
						<span>[{word.us_phonetic}]</span>
						<Tooltip content="播放美式发音" relationship="label">
							<Button
								appearance="transparent"
								size="small"
								icon={<Speaker124Regular className={phoneticIcon} />}
								aria-label="播放美式发音"
								onClick={() => playAudio('us')}
							/>
						</Tooltip>
						{blockedAudio === 'us' && <AudioBlockedHint />}
					</div>
				)}
				{word.uk_phonetic && (
					<div className="flex flex-row items-center justify-start gap-x-[1em] leading-[1.4em]">
						<span>UK</span>
						<span>[{word.uk_phonetic}]</span>
						<Tooltip content="播放英式发音" relationship="label">
							<Button
								appearance="transparent"
								size="small"
								icon={<Speaker124Regular className={phoneticIcon} />}
								aria-label="播放英式发音"
								onClick={() => playAudio('uk')}
							/>
						</Tooltip>
						{blockedAudio === 'uk' && <AudioBlockedHint />}
					</div>
				)}
			</div>
			<div className="leading-[1.4em]">
				<ul className="m-0 max-w-max list-none pl-0">
					{word.def_zh.map((def, index) => (
						<li key={index}>
							<span>{def}</span>
						</li>
					))}
				</ul>
			</div>
			{times > 0 && (
				<div className="bg-black leading-[1.4em] text-white">
					<span>标记 {times} 次</span>
				</div>
			)}
			<div className="w-full font-normal">
				<ul className="m-0 pl-0">
					{scenes.map((scene) => (
						<li
							key={scene.id}
							className="mb-1 list-inside list-disc text-sm leading-[1.2em] text-ink [overflow-wrap:anywhere]"
						>
							<SceneSentence scene={scene} onDelete={forgetScene} />
						</li>
					))}
				</ul>
			</div>
		</div>
	)
}
