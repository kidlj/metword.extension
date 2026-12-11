import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

// 把 Firefox MV2 构建产物镜像到 Safari Xcode 工程的 Resources 目录。
// Safari 工程由 safari-web-extension-converter --copy-resources 生成一次，
// 之后每次更新插件代码只需重跑本脚本（npm run safari:sync）。

const root = path.resolve(import.meta.dirname, '..')
const source = path.join(root, '.output', 'firefox-mv2')
const destination = path.join(
	root,
	'safari',
	'MetWord',
	'MetWord Extension',
	'Resources'
)

if (!existsSync(path.join(source, 'manifest.json'))) {
	console.error(
		`找不到 Firefox MV2 构建产物：${path.relative(root, source)}\n` +
			'请先运行 npm run build（npm run safari:sync 会自动执行）。'
	)
	process.exit(1)
}

if (!existsSync(path.dirname(destination))) {
	console.error(
		`找不到 Safari Xcode 工程：${path.relative(root, destination)}\n` +
			'请先用 safari-web-extension-converter --copy-resources 生成工程（见 README 的 Safari 一节）。'
	)
	process.exit(1)
}

// 镜像而不是合并：先清空旧的 Resources，避免已删除的产物残留在工程里。
rmSync(destination, { recursive: true, force: true })
mkdirSync(destination, { recursive: true })
cpSync(source, destination, { recursive: true })

function countFiles(directory) {
	return readdirSync(directory).reduce((count, name) => {
		const filePath = path.join(directory, name)
		return count + (statSync(filePath).isDirectory() ? countFiles(filePath) : 1)
	}, 0)
}

console.log(
	`Synced ${countFiles(destination)} files from ${path.relative(root, source)} ` +
		`to ${path.relative(root, destination)}`
)
