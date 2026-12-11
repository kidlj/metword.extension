import { defineBackground } from 'wxt/utils/define-background'

// 监听器在模块导入时注册；defineBackground 让 WXT 生成 background 入口。
import '../background_scripts/index'

export default defineBackground(() => {
	// no-op: 事件监听已在模块加载时注册
})
