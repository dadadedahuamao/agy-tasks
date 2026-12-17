// 原型的演示数据。时间固定在 2026-01-16 16:18，截图可复现
import type { Agy, Check, Folder, Project, Run, Task, Workspace } from '../shared/types.ts'

const at = (d: number, h: number, m: number, s = 0) => new Date(2026, 0, d, h, m, s).getTime()
const day = (d: number) => `2026-01-${String(d).padStart(2, '0')}`
export const NOW = at(16, 16, 18)
const minute = Math.floor(NOW / 6e4)
const calls = (...n: number[]): [number, number][] => n.map((v, i) => [minute - 11 + i, v])
const ac = (...a: string[]): Check[] => a.map((text) => ({ text, done: false }))
const ok = (...a: string[]): Check[] => a.map((text) => ({ text, done: true }))

const NAMES: [string, string][] = [
  ['商城前端', 'shop-web'], ['订单服务', 'order-service'], ['数据报表', 'data-report'], ['移动端', 'mobile-app'],
  ['组件库', 'ui-kit'], ['文档站点', 'docs-site'], ['搜索服务', 'search-service'], ['支付网关', 'pay-gateway'],
  ['消息推送', 'push-service'], ['运营后台', 'admin-web'], ['部署脚本', 'deploy-scripts'], ['数据同步', 'data-sync']
]
export const projects: Project[] = NAMES.map(([name, dir]) => ({ id: dir, name, dir, git: true, path: 'D:\\work\\' + dir }))
const main = (dir: string): Workspace => ({ id: 'D:\\work\\' + dir, projectId: dir, name: '项目目录', branch: 'main', path: 'D:\\work\\' + dir })
export const workspaces: Workspace[] = [
  ...NAMES.map(([, dir]) => main(dir)),
  { id: 'D:\\work\\data-report-log', projectId: 'data-report', name: '日志查询', branch: 'feat/log-query', path: 'D:\\work\\data-report-log' }
]
export const agy: Agy = {
  ready: true,
  version: '1.5.31',
  model: 'gemini-4-neon',
  models: [
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'], effort: 'high' },
    { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'], effort: 'medium' },
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'], effort: 'medium' },
    { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', efforts: ['medium', 'high'], effort: 'medium' }
  ]
}
/** agy 最近用过的目录 */
export const recents: Folder[] = [
  { name: 'shop-web', path: 'D:\\work\\shop-web', git: true, at: at(16, 15, 58), added: true },
  { name: 'coupon-center', path: 'D:\\work\\coupon-center', git: true, at: at(16, 10, 24) },
  { name: 'report-template', path: 'D:\\work\\report-template', git: false, at: at(15, 17, 40) },
  { name: 'gateway-config', path: 'D:\\work\\infra\\gateway-config', git: true, at: at(12, 9, 15) }
]
const tree: Record<string, [string, boolean][]> = {
  'D:\\': [['backup', false], ['work', false]],
  'D:\\work': [['admin-web', true], ['coupon-center', true], ['infra', false], ['order-service', true], ['report-template', false], ['shop-web', true], ['tools', false]],
  'D:\\work\\infra': [['gateway-config', true], ['nginx', false]]
}
export const folders = (path = 'D:\\work') => {
  const p = path.replace(/[\\/]+$/, '').replace(/^([a-z]:)$/i, '$1\\')
  const known = (q: string) => projects.some((o) => o.path === q)
  const join = (n: string) => (p.endsWith('\\') ? p : p + '\\') + n
  const up = p.slice(0, p.lastIndexOf('\\'))
  return {
    path: p, parent: /^[a-z]:\\$/i.test(p) ? undefined : /:$/.test(up) ? up + '\\' : up, git: known(p) || recents.some((o) => o.path === p && o.git), added: known(p),
    list: (tree[p] ?? []).map(([name, git]) => ({ name, git, path: join(name), added: known(join(name)) }))
  }
}

// 示例截图，用矢量图代替真实图片
const shot = (body: string, w = 640, h = 400) =>
  'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`)
const rows = (n: number, fn: (i: number) => string) => Array.from({ length: n }, (_, i) => fn(i)).join('')
const bar = (x: number, y: number, w: number, h: number, c: string, r = 4) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${c}"/>`
export const images: Record<string, string> = {
  'log-list.png': shot(
    bar(0, 0, 640, 400, '#fff', 0) + bar(0, 0, 640, 52, '#f2f5fa', 0) + bar(24, 18, 120, 16, '#2b6bd8') + bar(452, 14, 164, 24, '#dfe6f2', 6) +
      rows(7, (i) => bar(24, 76 + i * 44, 90, 12, '#c3cad6') + bar(140, 76 + i * 44, 260 + ((i * 53) % 120), 12, '#e2e6ee') + bar(570, 73 + i * 44, 46, 18, i % 3 ? '#d5efe2' : '#fbdcd9', 9))
  ),
  'export-dialog.png': shot(
    bar(0, 0, 640, 400, '#dde1e8', 0) + bar(130, 60, 380, 280, '#fff', 16) + bar(158, 88, 130, 16, '#2f3238') + bar(158, 128, 324, 36, '#eef0f4', 8) +
      bar(158, 178, 324, 36, '#eef0f4', 8) + bar(392, 284, 90, 34, '#15171a', 8) + bar(290, 284, 90, 34, '#eef0f4', 8)
  ),
  'csv-result.png': shot(
    bar(0, 0, 640, 400, '#fff', 0) + bar(0, 0, 640, 40, '#1d7a50', 0) + rows(9, (i) => bar(20, 56 + i * 36, 70, 11, '#9fb7ab') + bar(150, 56 + i * 36, 190, 11, '#d3ded8') + bar(420, 56 + i * 36, 120, 11, '#d3ded8'))
  ),
  'mobile.png': shot(
    bar(0, 0, 300, 520, '#f4f1ec', 0) + bar(24, 36, 140, 18, '#4a4640', 5) + bar(24, 76, 252, 120, '#eaa545', 14) + bar(24, 212, 252, 60, '#fff', 12) + bar(24, 284, 252, 60, '#fff', 12) + bar(24, 356, 252, 60, '#fff', 12),
    300, 520
  )
}

type Given = 'workspaceId' | 'access' | 'worktree'
type Seed = Omit<Task, 'projectName' | 'branch' | 'path' | 'run' | Given> & Partial<Pick<Task, Given>> & { run?: Partial<Run> }
const seeds: Seed[] = [
  {
    id: 't31', no: 31, title: '梳理本地启动步骤', status: 'todo', projectId: 'shop-web', priority: 'normal',
    desc: '只读查看 README 和构建配置，整理本地启动步骤，不修改文件。', accept: ac('列出所需环境和配置文件路径', '标注需要人工确认的事项'),
    createdAt: at(16, 9, 12), updatedAt: at(16, 9, 12), start: day(16), due: day(17)
  },
  {
    id: 't34', no: 34, title: '补充接口文档', status: 'todo', projectId: 'order-service', priority: 'low', worktree: true,
    desc: '梳理最新接口参数和响应示例，补充缺失说明。', accept: ac('覆盖全部对外接口', '每个接口至少一个响应示例'),
    createdAt: at(16, 11, 40), updatedAt: at(16, 11, 40), start: day(15), due: day(18)
  },
  {
    id: 't28', no: 28, title: '优化运行日志查询', status: 'running', projectId: 'data-report', workspaceId: 'D:\\work\\data-report-log', priority: 'high', effort: 'high', model: 'gemini-4-neon',
    desc: '检查日志查询链路，优化分页性能并补充回归测试。', images: ['log-list.png', 'mobile.png'],
    accept: [{ text: '万级日志分页响应在 300 毫秒内', done: false, images: ['log-list.png'] }, { text: '补充按时间范围筛选的回归测试', done: false }],
    createdAt: at(13, 10, 5), updatedAt: at(16, 16, 17, 20), start: day(13), due: day(16),
    run: {
      startedAt: at(16, 16, 5, 23), now: '运行 pnpm test run-log', calls: calls(1, 4, 6, 3, 5, 7, 4, 2, 6, 5, 3, 4),
      feed: [
        { at: at(16, 16, 17, 20), kind: 'run', text: '运行测试', detail: 'pnpm test run-log' },
        { at: at(16, 16, 15, 2), kind: 'edit', text: '新增 1 个文件', detail: 'run-log.test.ts' },
        { at: at(16, 16, 11, 24), kind: 'edit', text: '修改 2 个文件', detail: 'run-log.ts、query.ts' },
        { at: at(16, 16, 6, 48), kind: 'read', text: '读取 8 个文件', detail: 'src/run-log、src/query' },
        { at: at(16, 16, 5, 23), kind: 'start', text: '开始执行', detail: 'feat/log-query' }
      ],
      files: [{ path: 'src/run-log/run-log.ts', add: 54, del: 12 }, { path: 'src/query/query.ts', add: 32, del: 4 }, { path: 'src/run-log/run-log.test.ts', add: 17, del: 0 }],
      messages: [
        { role: 'tool', kind: 'read', text: '读取 8 个文件' },
        { role: 'agent', text: '瓶颈在 `query.ts` 的深分页：越往后翻，扫描的记录越多。我改成按**时间和编号**定位，再补充按时间范围筛选的回归测试。' },
        { role: 'tool', kind: 'edit', text: '修改 3 次文件' },
        { role: 'tool', kind: 'run', text: '运行 1 条命令' },
        { role: 'agent', text: '12 个用例已经通过，剩下 2 个正在执行。' }
      ]
    }
  },
  {
    id: 't29', no: 29, title: '修复订单分页异常', status: 'running', projectId: 'order-service', priority: 'normal', worktree: true,
    desc: '修复翻页后仍显示第一页数据的问题。', accept: ac('翻页后数据与页码一致', '补充翻页回归用例'),
    createdAt: at(14, 15, 20), updatedAt: at(16, 16, 17, 2), start: day(14), due: day(16),
    run: {
      worktree: 'D:\\work\\.agy-tasks\\AGY-029', branch: 'agy/agy-029', path: 'D:\\work\\.agy-tasks\\AGY-029',
      startedAt: at(16, 16, 12, 39), now: '修改 src/order/page.ts', calls: calls(0, 0, 0, 0, 0, 0, 0, 3, 5, 2, 6, 4),
      feed: [
        { at: at(16, 16, 17, 2), kind: 'edit', text: '修改 1 个文件', detail: 'src/order/page.ts' },
        { at: at(16, 16, 13, 30), kind: 'read', text: '读取 5 个文件', detail: 'src/order' },
        { at: at(16, 16, 12, 39), kind: 'start', text: '开始执行', detail: 'agy/agy-029' }
      ],
      files: [{ path: 'src/order/page.ts', add: 9, del: 6 }],
      messages: [
        { role: 'tool', kind: 'read', text: '读取 5 个文件' },
        { role: 'agent', text: '切换筛选条件时没有重置页码，所以翻页后仍在请求第一页。正在修改 `page.ts`。' }
      ]
    }
  },
  {
    id: 't33', no: 33, title: '重构缓存模块', status: 'pending', reason: 'permission', projectId: 'shop-web', priority: 'normal',
    desc: '梳理缓存模块的读写逻辑，减少重复请求。', accept: ac('相同请求 5 秒内只发出一次', '保留现有对外接口'),
    createdAt: at(14, 9, 30), updatedAt: at(16, 16, 16, 41), start: day(14), due: day(17),
    run: {
      startedAt: at(16, 15, 59, 56), now: '等你授权', calls: calls(3, 2, 5, 6, 1, 0, 2, 4, 3, 1, 5, 0), ask: '想运行 pnpm add lru-cache@11',
      request: { id: 'r1', kind: 'command', what: 'pnpm add lru-cache@11', cwd: 'D:\\work\\shop-web', why: '需要联网安装依赖，用它替换手写的过期清理。', always: 'Always allow pnpm add in this project' },
      feed: [
        { at: at(16, 16, 16, 41), kind: 'ask', text: '请求授权', detail: 'pnpm add lru-cache@11' },
        { at: at(16, 16, 9, 12), kind: 'read', text: '读取 6 个文件', detail: 'src/cache' },
        { at: at(16, 15, 59, 56), kind: 'start', text: '开始执行', detail: 'main' }
      ],
      files: [{ path: 'src/cache/index.ts', add: 21, del: 38 }],
      messages: [
        { role: 'agent', text: '先梳理缓存的读写入口，找出重复请求来自哪里。' },
        { role: 'tool', kind: 'read', text: '读取 6 个文件' },
        { role: 'agent', text: '三个页面各自维护过期时间，互相不知道对方已经请求过。我会合并成一个入口，并改用 `lru-cache` 处理过期。' }
      ]
    }
  },
  {
    id: 't30', no: 30, title: '确认数据迁移方案', status: 'pending', reason: 'question', projectId: 'data-report', priority: 'normal',
    desc: '对照迁移方案，核对影响范围及回滚步骤。', accept: ac('列出受影响的表和字段', '给出可执行的回滚步骤'),
    createdAt: at(15, 14, 0), updatedAt: at(16, 16, 2), start: day(15), due: day(16),
    run: {
      startedAt: at(16, 15, 41), endedAt: at(16, 16, 2), now: '', calls: calls(2, 4, 5, 3, 1, 0, 0, 0, 0, 0, 0, 0),
      ask: '是否先在测试环境验证迁移方案？确认后只生成验证清单，不改动数据库。',
      feed: [
        { at: at(16, 16, 2), kind: 'ask', text: '等你确认', detail: '迁移方案的验证范围' },
        { at: at(16, 15, 55), kind: 'edit', text: '新增 1 个文件', detail: 'docs/migration-plan.md' },
        { at: at(16, 15, 43), kind: 'read', text: '读取 11 个文件', detail: 'db/migrations、src/model' },
        { at: at(16, 15, 41), kind: 'start', text: '开始执行', detail: 'main' }
      ],
      files: [{ path: 'docs/migration-plan.md', add: 86, del: 0 }],
      messages: [
        { role: 'tool', kind: 'read', text: '读取 11 个文件' },
        { role: 'agent', text: '方案初稿写在 `docs/migration-plan.md`：\n- 先核对字段映射和历史数据量，再分批验证\n- 保留旧字段，核对通过后另行安排清理' },
        { role: 'tool', kind: 'edit', text: '修改 1 次文件' },
        { role: 'agent', text: '是否先在测试环境验证迁移方案？确认后只生成验证清单，不改动数据库。' }
      ]
    }
  },
  {
    id: 't32', no: 32, title: '调整登录页适配', status: 'pending', reason: 'review', projectId: 'mobile-app', priority: 'urgent', worktree: true,
    desc: '小屏手机上登录按钮被键盘遮住，调整布局。', images: ['mobile.png'], accept: [{ text: '键盘弹出时登录按钮可见', done: true }, { text: '横屏不出现滚动条', done: false }],
    createdAt: at(15, 10, 0), updatedAt: at(16, 15, 36), start: day(15), due: day(16),
    run: {
      worktree: 'D:\\work\\.agy-tasks\\AGY-032', branch: 'agy/agy-032', path: 'D:\\work\\.agy-tasks\\AGY-032',
      startedAt: at(16, 15, 12), endedAt: at(16, 15, 36), now: '', calls: calls(), ask: '登录页改成随键盘高度收缩，375 和 360 宽度下按钮都能看到。还没有在真机上试过横屏。',
      feed: [
        { at: at(16, 15, 36), kind: 'done', text: '提交结果', detail: '等你验收' },
        { at: at(16, 15, 30), kind: 'run', text: '运行测试', detail: 'npm test login' },
        { at: at(16, 15, 21), kind: 'edit', text: '修改 2 个文件', detail: 'login.tsx、login.css' },
        { at: at(16, 15, 12), kind: 'start', text: '开始执行', detail: 'agy/agy-032' }
      ],
      files: [{ path: 'src/pages/login.tsx', add: 18, del: 7 }, { path: 'src/pages/login.css', add: 26, del: 19 }],
      messages: [
        { role: 'tool', kind: 'read', text: '读取 4 个文件' },
        { role: 'tool', kind: 'edit', text: '修改 2 次文件' },
        { role: 'agent', text: '登录页改成随键盘高度收缩，375 和 360 宽度下按钮都能看到。还没有在真机上试过横屏。' }
      ]
    }
  },
  {
    id: 't27', no: 27, title: '更新部署文档', status: 'done', projectId: 'shop-web', priority: 'normal', desc: '更新部署文档中的环境要求和启动命令。',
    accept: ok('环境要求与实际一致', '启动命令可直接执行'), createdAt: at(12, 10, 0), updatedAt: at(16, 14, 27), doneAt: at(16, 14, 27), start: day(12), due: day(13),
    run: {
      startedAt: at(16, 14, 2), endedAt: at(16, 14, 21), now: '', calls: calls(), result: '已补充环境依赖、配置示例和部署命令。',
      feed: [
        { at: at(16, 14, 27), kind: 'done', text: '验收通过' },
        { at: at(16, 14, 21), kind: 'done', text: '提交结果', detail: '等你验收' },
        { at: at(16, 14, 10), kind: 'edit', text: '修改 2 个文件', detail: 'docs/deploy.md、README.md' },
        { at: at(16, 14, 2), kind: 'start', text: '开始执行', detail: 'main' }
      ],
      files: [{ path: 'docs/deploy.md', add: 41, del: 12 }, { path: 'README.md', add: 8, del: 3 }],
      messages: [{ role: 'tool', kind: 'read', text: '读取 7 个文件' }, { role: 'tool', kind: 'edit', text: '修改 2 次文件' }, { role: 'agent', text: '已补充环境依赖、配置示例和部署命令。' }]
    }
  },
  {
    id: 't26', no: 26, title: '精简操作说明', status: 'done', projectId: 'docs-site', priority: 'low', desc: '合并重复的操作说明。', accept: ok('删除重复段落'),
    createdAt: at(13, 9, 0), updatedAt: at(15, 18, 5), doneAt: at(15, 18, 5), start: day(13), due: day(15),
    run: {
      startedAt: at(15, 17, 40), endedAt: at(15, 17, 58), now: '', calls: calls(), result: '已合并 3 处重复说明。',
      feed: [{ at: at(15, 18, 5), kind: 'done', text: '验收通过' }, { at: at(15, 17, 40), kind: 'start', text: '开始执行', detail: 'main' }],
      files: [{ path: 'guide/usage.md', add: 12, del: 47 }], messages: [{ role: 'agent', text: '已合并 3 处重复说明。' }]
    }
  },
  ...([['t23', 23, '统一按钮样式', 'ui-kit', 9], ['t21', 21, '补充支付回调日志', 'pay-gateway', 7], ['t18', 18, '清理过期的构建脚本', 'deploy-scripts', 5]] as const).map(
    ([id, no, title, projectId, d]): Seed => ({
      id, no, title, status: 'done', projectId, priority: 'normal', desc: title + '。', accept: [], createdAt: at(d - 2, 10, 0), updatedAt: at(d, 17, 0), doneAt: at(d, 17, 0), archivedAt: at(d + 7, 9, 0),
      run: { startedAt: at(d, 16, 30), endedAt: at(d, 16, 50), now: '', calls: calls(), result: '已完成。', feed: [{ at: at(d, 17, 0), kind: 'done', text: '验收通过' }], files: [], messages: [{ role: 'agent', text: '已完成。' }] }
    })
  )
]
export const tasks: Task[] = seeds.map((s) => {
  const w = workspaces.find((x) => (s.workspaceId ? x.id === s.workspaceId : x.projectId === s.projectId))!
  return {
    access: 'ask', worktree: false, ...s, workspaceId: w.id, projectName: projects.find((p) => p.id === s.projectId)!.name,
    branch: s.run?.branch ?? w.branch, path: s.run?.path ?? w.path,
    run: s.run && ({ thread: 'demo-' + s.id, branch: w.branch, path: w.path, ...s.run } as Run)
  }
})
