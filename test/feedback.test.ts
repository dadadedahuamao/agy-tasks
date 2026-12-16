import test from 'node:test'
import assert from 'node:assert/strict'
import { categories, issueDraft, newIssue, repository } from '../src/ui/feedback.ts'

test('反馈跳转到 Agy 仓库，分类和特殊字符完整保留', () => {
  assert.equal(repository, 'https://github.com/dadadedahuamao/agy-tasks')
  for (const category of categories) {
    const draft = issueDraft(category, '  #1 & 2? ', ' 示例 + 50%\n中文 🐈 ', '0.1.0')
    const url = new URL(draft.url!)
    assert.equal(url.origin + url.pathname, repository + '/issues/new')
    assert.equal(url.searchParams.get('title'), '[' + category.name + '] #1 & 2?')
    assert.equal(url.searchParams.get('body'), '示例 + 50%\n中文 🐈\n\n---\n任务看板 v0.1.0')
  }
})

test('关闭版本附加和长文手动提交', () => {
  const short = issueDraft(categories[0], '标题', '正文')
  assert.equal(short.body, '正文')
  assert.ok(short.url?.startsWith(newIssue + '?'))
  const body = '内容'.repeat(1000)
  const long = issueDraft(categories[1], '标题', body)
  assert.equal(long.url, null)
  assert.equal(long.markdown, '# [功能建议] 标题\n\n' + body)
})
