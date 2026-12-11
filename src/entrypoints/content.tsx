import { defineContentScript } from 'wxt/utils/define-content-script'
import { mount } from '../content_scripts/App'
import '../content_scripts/style.css'

export default defineContentScript({
	matches: ['*://*/*'],
	runAt: 'document_idle',
	// 正文经常在 iframe 里（Storybook/Fluent UI 文档、嵌入式编辑器等），
	// 只在顶层文档注入会导致这些页面划词无反应
	allFrames: true,
	main() {
		mount()
	},
})
