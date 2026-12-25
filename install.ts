import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const config = process.env.PI_CONFIG_DIR || join(homedir(), '.omp')
const agent = process.env.PI_CODING_AGENT_DIR || join(config, 'agent')
const extensions = resolve(agent, 'extensions')

execFileSync(process.execPath, ['install', '--frozen-lockfile', '--ignore-scripts'], {
  cwd: join(import.meta.dir, 'turn-diff'),
  stdio: 'inherit',
})

async function install(name: string) {
  const target = join(extensions, `${name}.js`)
  const build = await Bun.build({
    entrypoints: [join(import.meta.dir, name, 'index.ts')],
    target: 'bun',
    format: 'esm',
  })
  if (!build.success) throw new AggregateError(build.logs, `${name} 打包失败`)

  const temp = `${target}.${randomUUID()}.tmp`
  try {
    await Bun.write(temp, build.outputs[0])
    renameSync(temp, target)
  } finally {
    rmSync(temp, { force: true })
  }
  console.log(`已安装 ${target}`)
}

mkdirSync(extensions, { recursive: true })
await install('turn-diff')
await install('smart-commit')
await install('export-range')
console.log('重启 omp 后输入 /diff、/gcommit --help 或 /export-range。')
