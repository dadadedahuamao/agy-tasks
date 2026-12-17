import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPromptProjects,
  filterPromptProjects,
  formatProjectLabel
} from '../src/ui/prompt.ts'
import { buildPromptText, FIXED_RULE } from '../src/shared/prompt.ts'

test('提示词拼接遵循精简模板并按需附带图片数量', () => {
  const plain = buildPromptText({
    projectName: '当前会话项目',
    projectPath: '',
    status: '执行中',
    request: '图中 34 个接口各建一单，分析生产环境参数差异并给出处理方案。',
    imageCount: 0
  })
  assert.equal(
    plain,
    `${FIXED_RULE}\n项目：当前会话项目 · 默认状态：执行中（立即执行，run=true）\n\n需求：图中 34 个接口各建一单，分析生产环境参数差异并给出处理方案。`
  )

  const withPhotos = buildPromptText({
    projectName: 'Agy Tasks',
    projectPath: 'E:\\Project\\github\\agy-tasks\\',
    status: '待执行',
    request: '  核对接口差异  ',
    imageCount: 3
  })
  assert.equal(
    withPhotos,
    `${FIXED_RULE}\n项目：E:/Project/github/agy-tasks · 默认状态：待执行（仅保存，run=false） · 请先读取全部 3 张图片\n\n需求：核对接口差异`
  )
})

test('项目列表支持重名目录消歧、最近使用与关键词搜索', () => {
  const { options, recentIds } = buildPromptProjects(
    [
      { id: 'p1', name: 'Agy Tasks', path: 'E:\\Project\\github\\agy-tasks' },
      { id: 'p2', name: 'Agy Tasks', path: 'D:/Archive/agy-tasks' },
      { id: 'p3', name: '订单中心', path: 'E:/Project/shop/orders' }
    ],
    [],
    ['p2']
  )
  assert.deepEqual(options.map((p) => p.id), ['p1', 'p2', 'p3'])
  assert.deepEqual(recentIds, ['p2', 'p1', 'p3'])
  assert.equal(formatProjectLabel(options[0]!, options), 'Agy Tasks · github')
  assert.equal(formatProjectLabel(options[1]!, options), 'Agy Tasks · Archive')
  assert.equal(formatProjectLabel(options[2]!, options), '订单中心')

  const matched = filterPromptProjects(options, recentIds, 'shop/orders', false)
  assert.deepEqual(
    matched.map((x) => x.id),
    ['p3']
  )
})
