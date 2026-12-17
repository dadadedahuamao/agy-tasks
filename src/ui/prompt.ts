// 提示词建单的纯文本规则、示例与项目整理逻辑
export type PromptStatus = '执行中' | '待执行'
export type PromptSampleKey = '' | 'image' | 'sheet' | 'context' | 'list' | 'single'

export interface PromptProjectOption {
  id: string
  name: string
  path: string
  envName?: string
}

export interface PromptProjectSource {
  id: string
  name: string
  path?: string
  dir?: string
  envName?: string
}

export interface PromptWorkspaceSource {
  projectId: string
  path: string
}

export interface PromptSampleMeta {
  key: Exclude<PromptSampleKey, ''>
  label: string
  icon: string
  color: string
  text: string
}

export const CURRENT_PROJECT_ID = '__current__'

export const FIXED_RULE = `按我的要求核对对象和数量，直接在看板建单，信息不足时只问缺口。
标题写对象和目标，描述用一句话写清交付物和必要约束。
建单时不查库、不搜代码、不预设结论，分析和方案留到任务执行时完成。`

export const PROMPT_SAMPLES: PromptSampleMeta[] = [
  {
    key: 'image',
    label: '截图拆单',
    icon: 'image',
    color: '#7764ea',
    text: '图中 34 个接口各建一单，分析生产环境参数差异并给出处理方案。'
  },
  {
    key: 'sheet',
    label: 'Excel 表格',
    icon: 'table',
    color: '#1d9a74',
    text: '请按随附 Excel 的「需求清单」工作表建单。每个需求编号建一个任务，合并同一编号下的多行说明，保留负责人备注和验收标准。'
  },
  {
    key: 'context',
    label: '会话上下文',
    icon: 'message-square',
    color: '#4786df',
    text: '把我们刚才确认的 8 个优化点分别建成任务，保留讨论中确定的范围和验收标准，暂时搁置的方案不用建单。'
  },
  {
    key: 'list',
    label: '任务清单',
    icon: 'list-checks',
    color: '#d48c31',
    text: '请分别创建以下 3 个任务。\n1. 修复登录失败后验证码没有刷新的问题。\n2. [高优] 订单列表支持按当前筛选条件导出 Excel。\n3. [待执行] 整理角色权限变更的审计字段说明。'
  },
  {
    key: 'single',
    label: '单个任务',
    icon: 'circle-check',
    color: '#7a839b',
    text: '请创建一个任务，优化登录页的错误提示。密码错误时保留账号、刷新验证码，并把焦点移到验证码输入框。'
  }
]

export const DEMO_INTERFACE_CODES: string[] = [
  'MES_CWGX_C_001',
  ...Array.from({ length: 33 }, (_, i) => `IF-${String(i + 2).padStart(3, '0')}`)
]

/** 统一路径分隔符为正斜杠，便于展示和跨平台搜索 */
export function normalizeDisplayPath(raw?: string): string {
  return raw ? raw.replace(/\\/g, '/').replace(/\/+$/, '') : ''
}

/** 构造默认草稿映射，空字符串键保留用户自己的输入 */
export function createInitialDrafts(): Record<PromptSampleKey, string> {
  const drafts: Record<PromptSampleKey, string> = {
    '': '',
    image: '',
    sheet: '',
    context: '',
    list: '',
    single: ''
  }
  for (const item of PROMPT_SAMPLES) drafts[item.key] = item.text
  return drafts
}

/** 将看板项目与工作区列表整理为选择器候选项与最近使用顺序 */
export function buildPromptProjects(
  projects: PromptProjectSource[],
  workspaces: PromptWorkspaceSource[],
  recentProjectIds: string[]
): { options: PromptProjectOption[]; recentIds: string[] } {
  const pathByProject = new Map<string, string>()
  for (const ws of workspaces) {
    if (!pathByProject.has(ws.projectId) && ws.path) pathByProject.set(ws.projectId, normalizeDisplayPath(ws.path))
  }
  const options: PromptProjectOption[] = [
    { id: CURRENT_PROJECT_ID, name: '当前会话项目', path: '' },
    ...projects.map((project) => ({
      id: project.id,
      name: project.name,
      path: normalizeDisplayPath(project.path) || pathByProject.get(project.id) || '',
      envName: project.envName
    }))
  ]
  const validIds = new Set(projects.map((p) => p.id))
  const recentIds: string[] = []
  for (const id of recentProjectIds) {
    if (validIds.has(id) && !recentIds.includes(id)) recentIds.push(id)
    if (recentIds.length >= 3) break
  }
  if (recentIds.length < 3) {
    for (const project of projects) {
      if (!recentIds.includes(project.id)) recentIds.push(project.id)
      if (recentIds.length >= 3) break
    }
  }
  return { options, recentIds }
}

/** 生成项目按钮的紧凑展示名称，重名项目补充父目录或环境标识 */
export function formatProjectLabel(option: PromptProjectOption, all: PromptProjectOption[]): string {
  if (option.id === CURRENT_PROJECT_ID) return option.name
  const duplicates = all.filter((item) => item.name === option.name).length
  if (duplicates <= 1) return option.envName ? `${option.name} · ${option.envName}` : option.name
  if (option.envName) return `${option.name} · ${option.envName}`
  const parts = option.path.split('/').filter(Boolean)
  const parent = parts.length >= 2 ? parts[parts.length - 2] : ''
  return parent ? `${option.name} · ${parent}` : option.name
}

/** 按默认最近列表、全部展开态或关键词搜索过滤项目候选项 */
export function filterPromptProjects(
  options: PromptProjectOption[],
  recentIds: string[],
  query: string,
  browseAll: boolean
): PromptProjectOption[] {
  const keyword = normalizeDisplayPath(query.trim()).toLowerCase()
  const byId = new Map(options.map((item) => [item.id, item]))
  if (!keyword && !browseAll) {
    const ids = [CURRENT_PROJECT_ID, ...recentIds.filter((id) => id !== CURRENT_PROJECT_ID)]
    return ids.map((id) => byId.get(id)).filter((item): item is PromptProjectOption => !!item)
  }
  return options.filter((item) => {
    if (!keyword && item.id === CURRENT_PROJECT_ID) return false
    const haystack = [item.name, item.path, item.envName ?? ''].join(' ').toLowerCase()
    return haystack.includes(keyword)
  })
}

/** 按最终精简模板组装建单提示词原文 */
export function buildPromptText(input: {
  projectName: string
  projectPath?: string
  status: PromptStatus
  request: string
  imageCount: number
}): string {
  const projectTarget = normalizeDisplayPath(input.projectPath) || input.projectName || '当前会话项目'
  const settings = [`项目：${projectTarget}`, `状态：${input.status}`]
  if (input.imageCount > 0) settings.push(`应附 ${input.imageCount} 张图片`)
  return [FIXED_RULE, settings.join(' · '), '', `需求：${input.request.trim()}`].join('\n')
}
