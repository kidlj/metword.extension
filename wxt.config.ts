import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type UserManifest } from 'wxt'

// Firefox 专属字段，只写进 -b firefox 的产物，避免污染 Chrome / Edge manifest：
// - AMO 上已发布版本的 add-on ID，必须保持不变，否则 Firefox 会把后续上传
//   当成一个新扩展（无法覆盖更新）；
// - Firefox 要求的数据收集声明：划词时会把页面 URL 和句子文本发送到
//   app.metword.co，页面文本属于 websiteContent，URL 属于 browsingActivity。
const firefoxManifest: UserManifest = {
	browser_specific_settings: {
		gecko: {
			id: '{96401512-49f3-4def-be0f-f6971dfe5601}',
			data_collection_permissions: {
				required: ['websiteContent', 'browsingActivity'],
			},
		},
	},
}

// See https://wxt.dev/api/config.html
export default defineConfig({
	srcDir: 'src',
	publicDir: 'src/public',
	// manifestVersion 交给 WXT 按目标浏览器决定：
	// Firefox / Safari → MV2，Chrome / Edge → MV3
	modules: ['@wxt-dev/module-react'],
	vite: () => ({
		// Tailwind 只处理 shadow 内卡片样式，编译结果由 ShadowView 注入 shadow root
		plugins: [tailwindcss()],
	}),
	dev: {
		server: {
			// 本地 API 服务默认占用 3000（插件 API 也指向它），
			// WXT 的 dev server 换一个端口，避免冲突。
			port: 3010,
			origin: 'http://localhost:3010',
			strictPort: true,
		},
	},
	zip: {
		// Safari 的 Xcode 工程和同步进工程的扩展产物与 Firefox 包无关，
		// 不打进提交 AMO 的 sources zip。
		excludeSources: ['safari/**'],
	},
	manifest: (env) => ({
		name: '遇见单词 MetWord',
		description: '遇见单词是一款划词标记生词的浏览器扩展：遇到不认识的单词随手标记，它会记住你标记过的每一个单词。',
		homepage_url: 'https://metword.co',
		// 按 MV3 写法配置，WXT 构建 MV2 时会自动转换为
		// browser_action / 合并 host_permissions 到 permissions
		permissions: ['storage'],
		host_permissions: [
			'http://127.0.0.1/*',
			'http://localhost/*',
			'https://*.metword.co/*',
		],
		icons: {
			'512': 'icons/icon.png',
		},
		action: {
			default_title: 'MetWord',
			default_icon: {
				'512': 'icons/icon.png',
			},
		},
		...(env.browser === 'firefox' ? firefoxManifest : {}),
	}),
})
