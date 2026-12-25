import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const source = join(import.meta.dir, 'turn-diff')
const config = process.env.PI_CONFIG_DIR || join(homedir(), '.omp')
const agent = process.env.PI_CODING_AGENT_DIR || join(config, 'agent')
const extensions = resolve(agent, 'extensions')
const target = join(extensions, 'turn-diff.js')

execFileSync(process.execPath, ['install', '--frozen-lockfile', '--ignore-scripts'], {
  cwd: source,
  stdio: 'inherit',
})

const build = await Bun.build({
  entrypoints: [join(source, 'index.ts')],
  target: 'bun',
  format: 'esm',
})
if (!build.success) throw new AggregateError(build.logs, 'turn-diff 打包失败')

mkdirSync(extensions, { recursive: true })
const temp = `${target}.${randomUUID()}.tmp`
try {
  await Bun.write(temp, build.outputs[0])
  renameSync(temp, target)
} finally {
  rmSync(temp, { force: true })
}
console.log(`已安装 ${target}\n重启 omp 后输入 /diff 查看变更。`)
