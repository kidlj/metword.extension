import browser from 'webextension-polyfill'

export interface Config {
	apiBaseURL: string
	appURL: string
	signInURL: string
	/** 扩展版本过低提示里的升级落地页 */
	upgradeURL: string
	audioURL: string
}

const development: Config = {
	apiBaseURL: "http://localhost:3000",
	appURL: "http://localhost:3000",
	signInURL: "http://localhost:3000",
	upgradeURL: "http://localhost:3000",

	audioURL: "https://media.metword.co/audio"
}

const production: Config = {
	apiBaseURL: "https://app.metword.co",
	appURL: "https://app.metword.co",
	signInURL: "https://app.metword.co",
	upgradeURL: "https://metword.co",

	audioURL: "https://media.metword.co/audio"
}

export default import.meta.env.PROD ? production : development

/**
 * 直接读取构建产物 manifest 的 version（WXT 从 package.json 生成），
 * 保证 X-UA 与发布版本一致。服务端按 X-UA 中的版本号决定 /api/word、
 * /api/scene 的响应形状，以及 mutation 是否附带 times 增量。
 */
export const version = browser.runtime.getManifest().version

export const userAgent = `MetWord-Extension/${version}`
