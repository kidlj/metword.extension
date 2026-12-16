### Browser extensions for MetWord

https://metword.co

遇见单词是一款划词标记生词的浏览器扩展：遇到不认识的单词随手标记，它会记住你标记过的每一个单词。

### Build targets

`main` 通过 WXT 同时产出 MV2 / MV3 包：

- Firefox / Safari：Manifest V2，`npm run build`（产物 `.output/firefox-mv2`）
- Chrome / Edge：Manifest V3，`npm run build:chrome` / `npm run build:edge`
  （产物 `.output/chrome-mv3` / `.output/edge-mv3`）

`manifest_v3` 分支已合并回 `main`，不再维护。

### Safari

Safari 扩展复用 Firefox MV2 构建产物，用 Xcode 自带的 Safari Web Extension
Converter 转成 macOS 的 Xcode 工程（`safari/MetWord/MetWord.xcodeproj`）。
首次生成工程（或产物结构变化、需要重新生成工程时）：

	$ npm run build
	$ xcrun safari-web-extension-converter .output/firefox-mv2 \
	    --project-location safari --app-name MetWord \
	    --bundle-identifier com.metwords.MetWords \
	    --swift --macos-only --copy-resources --no-open --no-prompt --force

之后每次更新插件代码，运行：

	$ npm run safari:sync

它会先 `npm run build`，再把 `.output/firefox-mv2` 镜像到
`safari/MetWord/MetWord Extension/Resources`，不需要重跑 converter。
该命令是幂等的，可以反复执行。注意 Xcode 工程按文件逐个引用资源：如果产物里
新增了顶层文件（例如新的 entrypoint），需要重跑 converter，或在 Xcode 里手动
把文件加入 `MetWord Extension` target。

### Build

	$ npm install
	$ npm run dev

构建工具是 [WXT](https://wxt.dev)，`npm install` 会自动执行 `wxt prepare`
生成类型和 `.wxt/tsconfig.json`。

### Release

	$ npm install
	$ npm run build

Firefox/MV2 产物在 `.output/firefox-mv2`，Chrome/Edge 的 MV3 产物分别在
`.output/chrome-mv3`、`.output/edge-mv3`。也可以运行 `npm run zip`、
`npm run zip:chrome`、`npm run zip:edge` 生成对应 zip。

### Project structure

- `src/entrypoints/content.tsx`：content script 入口，匹配所有页面；
- `src/entrypoints/background.ts`：background 入口；
- `src/content_scripts/`、`src/background_scripts/`：实际逻辑；
- `src/public/icons/`：图标等静态资源，会原样复制到产物根目录；
- `safari/`：Safari Web Extension Converter 生成的 macOS Xcode 工程；
- `wxt.config.ts`：manifest、模块和构建配置。

### Debug in Firefox

	$ npm run debug

等价于 `wxt -b firefox`：WXT 启动 dev server 和 Firefox，加载扩展并在
源码变化时自动重载。content script 有变化时 WXT 会重新注入；如果页面
没有自动刷新，手动刷新一次即可。Chrome MV3 调试使用
`npm run dev:chrome`（`wxt -b chrome`）。

- `npm run typecheck`：单独运行 TypeScript 类型检查；
- `npm run lint:extension`：先构建，再用 `web-ext lint` 检查
  `.output/firefox-mv2`；
- `npm run lint:extension:chrome`：只构建 `.output/chrome-mv3`。
  `web-ext lint` 是 Firefox 专用检查，Chrome 产物以上传 Web Store 时的
  校验为准；
- 默认使用 `src/config.ts` 里的 development 配置（API 指向
  `http://localhost:3000`）。