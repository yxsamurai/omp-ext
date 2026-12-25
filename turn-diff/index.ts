import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, lstatSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { spawn } from 'node:child_process'
import { structuredPatch, formatPatch } from './node_modules/diff/libesm/index.js'
import type { ExtensionAPI, ExtensionContext } from '@oh-my-pi/pi-coding-agent'

const storage = join(homedir(), '.omp', 'turn-diff')
const skip = ['.git', '.svn', '.hg', '.omp', 'node_modules', '.venv', '__pycache__', '.next', '.cache', 'target', 'dist', 'build', 'coverage']
type Snapshot = Map<string, string | null | undefined>
type Change = { path: string, before: string | null, after: string | null }
type Round = { time: number, changes: Change[] }

function* targets(tool: string, args: Record<string, unknown>) {
  if (tool === 'ast_edit') {
    if (Array.isArray(args.paths)) yield* args.paths
    return
  }
  yield args.path
  if (tool === 'write') return
  if (Array.isArray(args.edits)) for (const edit of args.edits) yield edit?.rename
  const patch = args.input ?? args.patch
  if (typeof patch !== 'string') return
  const header = patch.startsWith('@@:open ') ? /^@@:open (.+)$/gm
    : patch.startsWith('# ') ? /^# (.+)$/gm
    : /^(?:\[(.+)#[a-fA-F0-9]{4}\]|MV (.+)|\*\*\* (?:Add File|Update File|Delete File|Move to): (.+))$/gm
  for (const match of patch.matchAll(header)) yield match[1] ?? match[2] ?? match[3]
}

function localPath(root: string, value: unknown) {
  if (typeof value !== 'string' || !value) return
  const raw = value.replace(/^\[(.+)#[\da-f]{4}\]$/i, '$1')
  const name = raw.startsWith('"') ? JSON.parse(raw) : raw
  if (typeof name !== 'string' || /:\/\/|[*?]|^[\\/]{2}/.test(name)) return
  const path = relative(root, resolve(root, name))
  if (!path || isAbsolute(path) || path.split(sep).some(p => p === '..' || skip.includes(p.toLowerCase()))) return
  if (/^(\.env($|\.)|\.npmrc$|\.netrc$|id_(rsa|ed25519)$)|\.(pem|key|pfx|p12|png|jpe?g|gif|webp|zip|exe|dll|pdf|mp4|woff2?)$/i.test(basename(path))) return
  return path.split(sep).join('/')
}

// null means absent; undefined means unreadable or excluded, never a deletion.
function snapshot(root: string, path: string) {
  try {
    const file = join(root, path)
    for (let parent = dirname(file); parent !== root; parent = dirname(parent)) {
      if (lstatSync(parent, {throwIfNoEntry:false})?.isSymbolicLink()) return
    }
    const stat = lstatSync(file, {throwIfNoEntry:false})
    if (!stat) return null
    if (!stat.isFile() || stat.size > 2 ** 20) return
    const data = readFileSync(file)
    if (data.includes(0)) return
    return new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(data)
  } catch {
    // A failed snapshot must not prevent the underlying tool from running.
    return undefined
  }
}

function render({path, before, after}: Change) {
  const kind = before === null ? 'A' : after === null ? 'D' : 'M'
  const patch = structuredPatch(before === null ? '/dev/null' : `a/${path}`, after === null ? '/dev/null' : `b/${path}`, before ?? '', after ?? '', '', '', {timeout: 100})
  let plus = 0, minus = 0
  for (const h of patch?.hunks ?? []) for (const line of h.lines) {
    if (line.startsWith('+')) plus++
    if (line.startsWith('-')) minus++
  }
  const label = `${kind}  ${path}  ${patch ? `+${plus} -${minus}` : '大型差异'}`
  const diff = patch?.hunks.length ? `diff --git a/${path} b/${path}\n${formatPatch(patch)}` : ''
  return {label, diff}
}

function rounds(dir: string) {
  return existsSync(dir) ? readdirSync(dir).filter(n => /^\d+-[\da-f-]+\.gz$/.test(n)).sort() : []
}
function load(dir: string, name: string): Round {
  return JSON.parse(gunzipSync(readFileSync(join(dir, name))).toString())
}
function cumulative(dir: string, names: string[]) {
  const total = new Map<string, Change>()
  for (const name of names) for (const c of load(dir, name).changes) {
    const prev = total.get(c.path)
    if (prev) prev.after = c.after
    else total.set(c.path, c)
  }
  return [...total.values()].filter(c => c.before !== c.after)
}
function widget(ctx: ExtensionContext, changes: Change[], skipped = 0) {
  const lines = changes.slice(0, 8).map(c => render(c).label)
  if (changes.length > 8) lines.push(`… 另有 ${changes.length - 8} 个文件`)
  if (lines.length) lines.unshift(`本轮变更 · ${changes.length} 文件  /diff · /diff history${skipped ? '  (部分文件跳过)' : ''}`)
  ctx.ui.setWidget('turn-diff', lines.length ? lines : undefined)
}
async function openCode(dir: string, change: Change) {
  const exe = process.platform === 'win32' ? [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles].map(p => join(p ?? '', 'Microsoft VS Code', 'Code.exe')).find(p => parse(p).root && existsSync(p)) : 'code'
  if (!exe) throw Error('未找到 VS Code')
  const folder = join(dir, 'views', randomUUID())
  const paths = ['before', 'after'].map((side, i) => {
    const parent = join(folder, side)
    mkdirSync(parent, {recursive:true, mode:0o700})
    const file = join(parent, basename(change.path))
    writeFileSync(file, (i ? change.after : change.before) ?? '', {mode:0o600})
    return file
  })
  const {promise, resolve: ok, reject} = Promise.withResolvers<void>()
  const child = spawn(exe, ['--diff', ...paths], {stdio:'ignore', detached:true})
  child.once('error', reject)
  child.once('spawn', () => { child.unref(); ok() })
  await promise
}

export default function turnDiff(pi: ExtensionAPI) {
  const active = new Map<string, Snapshot>()
  const directory = (ctx: ExtensionContext) => join(storage, createHash('sha256').update(JSON.stringify([resolve(ctx.cwd), ctx.sessionManager.getSessionId()])).digest('hex'))
  const warn = (ctx: ExtensionContext, e: unknown) => ctx.ui.notify(`turn-diff: ${String(e)}`, 'warning')
  pi.on('session_start', (_, ctx) => {
    if (!ctx.hasUI || ctx.agent.kind !== 'main') return
    try {
      const dir = directory(ctx), last = rounds(dir).at(-1)
      widget(ctx, last ? load(dir, last).changes : [])
    } catch (e) { warn(ctx, e) }
  })
  pi.on('agent_start', (_, ctx) => {
    if (!ctx.hasUI || ctx.agent.kind !== 'main') return
    active.set(directory(ctx), new Map())
  })
  pi.on('tool_call', ({toolName, input}, ctx) => {
    if (!ctx.hasUI || ctx.agent.kind !== 'main' || !['write', 'edit', 'apply_patch', 'ast_edit'].includes(toolName)) return
    const files = active.get(directory(ctx))
    if (!files) return
    const root = resolve(ctx.cwd)
    try {
      for (const target of targets(toolName, input)) {
        const path = localPath(root, target)
        if (path && !files.has(path)) files.set(path, snapshot(root, path))
      }
    } catch (e) { warn(ctx, e) }
  })
  pi.on('agent_end', (_, ctx) => {
    if (!ctx.hasUI || ctx.agent.kind !== 'main') return
    const dir = directory(ctx), start = active.get(dir)
    if (!start) return
    active.delete(dir)
    try {
      const changes: Change[] = []
      let skipped = 0
      const root = resolve(ctx.cwd)
      for (const [path, before] of start) {
        const after = before === undefined ? undefined : snapshot(root, path)
        if (before === undefined || after === undefined) skipped++
        else if (before !== after) changes.push({path, before, after})
      }
      widget(ctx, changes, skipped)
      if (!changes.length) return
      const time = Date.now()
      mkdirSync(dir, {recursive:true, mode:0o700})
      writeFileSync(join(dir, `${time}-${randomUUID()}.gz`), gzipSync(JSON.stringify({time, changes}), {level:1}), {mode:0o600})
    } catch (e) { warn(ctx, e) }
  })
  pi.registerCommand('diff', {
    description: '本轮文件差异 · history | all | open | clear',
    async handler(args, ctx) {
      const dir = directory(ctx), op = args.trim()
      try {
        if (op === 'clear') {
          if (await ctx.ui.confirm('清除本会话差异？', '删除历史快照及 VS Code 对比副本，不修改项目文件。')) {
            rmSync(dir, {recursive:true, force:true}); widget(ctx, [])
          }
          return
        }
        if (!['', 'all', 'history', 'open'].includes(op)) return ctx.ui.notify('/diff [history|all|open|clear]', 'info')
        const names = rounds(dir)
        if (!names.length) return ctx.ui.notify('本会话暂无文件变更', 'info')
        let name = names.at(-1)!
        if (op === 'history') {
          const labels = names.map((n,i) => `#${i+1}  ${new Date(Number(n.split('-')[0])).toLocaleString()}`).reverse()
          const selected = await ctx.ui.select('选择变更轮次', labels)
          if (!selected) return
          name = names[names.length - 1 - labels.indexOf(selected)]
        }
        const changes = op === 'all' ? cumulative(dir, names) : load(dir, name).changes
        if (!changes.length) return ctx.ui.notify('没有净变更', 'info')
        const items = changes.map(render)
        let diff = items.map(i => i.diff).join('\n')
        if (op === 'open' || changes.length > 20 || diff.length > 50000 || items.some(i => !i.diff)) {
          const labels = items.map(i => i.label)
          const selected = labels.length === 1 ? labels[0] : await ctx.ui.select('选择文件', labels)
          if (!selected) return
          const index = labels.indexOf(selected)
          diff = items[index].diff
          if (op === 'open') return await openCode(dir, changes[index])
          if (!diff || diff.length > 50000) {
            if (await ctx.ui.confirm(selected, '空文件或差异过大，使用 VS Code 查看？')) await openCode(dir, changes[index])
            return
          }
        }
        await ctx.annotations.open({source:{kind:'diff', diff, label:op === 'all' ? '会话累计' : `变更 #${names.indexOf(name)+1}`}, deliver:'paste'})
      } catch (e) { warn(ctx, e) }
    }
  })
}
