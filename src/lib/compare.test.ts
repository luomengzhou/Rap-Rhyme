import { describe, expect, it } from 'vitest'
import { applyFit, draftLines, fitInput, hasBlankInside, parseFit, tidyDraft, analyzeInput, applyMarks, parseAnalysis, bodyText, countLines, describeCompare, guessSections, joinDraft, mergeUp, newReference, setBody, splitAt, splitDraft, turnsOf } from './compare'

// 以下全是为测试编的句子，不是任何真实歌曲的歌词
const DRAFT = '[Verse 1]\n第一行\n第二行\n\n[Hook]\n钩子一\n钩子二'

describe('左边草稿按段切开', () => {
  it('切开再接回去一个字都不变', () => {
    expect(joinDraft(splitDraft(DRAFT))).toBe(DRAFT)
    expect(joinDraft(splitDraft('开头一句\n\n[A]\nx\n'))).toBe('开头一句\n\n[A]\nx\n')
  })
  it('改一段不动别的段，段间空行保留', () => {
    const secs = splitDraft(DRAFT)
    expect(bodyText(secs, 0)).toBe('第一行\n第二行')
    expect(joinDraft(setBody(secs, 0, '换一行\n再换一行\n多一行'))).toBe('[Verse 1]\n换一行\n再换一行\n多一行\n\n[Hook]\n钩子一\n钩子二')
  })
  it('空草稿没有段；不算空行和备注行', () => {
    expect(splitDraft('')).toEqual([])
    expect(countLines(['a', '', '(备注)', 'b'])).toBe(2)
  })
})

const RAW = '[Verse 1]\n甲一\n甲二\n甲三\n[Hook]\n乙一\n乙二'

describe('在段尾按回车', () => {
  it('段尾打的换行不会被吞，段间空行也还在', () => {
    let secs = splitDraft(DRAFT)
    secs = setBody(secs, 0, '第一行\n第二行\n') // 在最后一行末尾按了回车
    expect(bodyText(secs, 0)).toBe('第一行\n第二行\n')
    expect(joinDraft(secs)).toBe('[Verse 1]\n第一行\n第二行\n\n\n[Hook]\n钩子一\n钩子二')
    // 最后一段的段尾也一样
    secs = setBody(secs, 1, '钩子一\n钩子二\n')
    expect(bodyText(secs, 1)).toBe('钩子一\n钩子二\n')
  })
})

describe('右边参考歌词切段', () => {
  it('有标题就照标题', () => {
    const s = guessSections(RAW)
    expect(s.map((x) => x.name)).toEqual(['Verse 1', 'Hook'])
    expect(s.map((x) => x.lines.length)).toEqual([3, 2])
    expect(s.map((x) => x.pair)).toEqual([0, 1])
  })
  it('没有标题就按空行切，重复出现的段猜成 Hook', () => {
    const s = guessSections('甲一\n甲二\n\n乙一\n乙二\n\n甲一\n甲二\n\n丙一\n丙二')
    expect(s.map((x) => x.name)).toEqual(['Hook', 'Verse 1', 'Hook', 'Verse 2'])
  })
  it('中文标题、括号标题也认', () => {
    expect(guessSections('【副歌】\n一\n(Bridge)\n二').map((x) => x.name)).toEqual(['副歌', 'Bridge'])
  })
  it('手动在某行切开、并回上一段', () => {
    let s = guessSections(RAW)
    s = splitAt(s, 0, 2)
    expect(s.map((x) => x.lines.length)).toEqual([2, 1, 2])
    expect(s[1].pair).toBe(-1) // 下一段已经对着左边的 Hook 了，新切的先不配
    s = mergeUp(s, 1)
    expect(s.map((x) => x.lines.length)).toEqual([3, 2])
  })
  it('转折点和说明给 Claude 的文字', () => {
    const s = guessSections(RAW)
    s[0].lines[1].turn = '从愤怒转成自嘲'
    expect(turnsOf(s)).toEqual([{ si: 0, li: 1, turn: '从愤怒转成自嘲', text: '甲二' }])
    const r = { ...newReference('d', '示例', '某人'), bpm: 90, sections: s }
    const text = describeCompare(r, splitDraft(DRAFT))
    expect(text).toContain('参考 3 行')
    expect(text).toContain('对应我的「Verse 1」，现在写了 2 行')
    expect(text).toContain('转折点 第 2 行「甲二」：从愤怒转成自嘲')
  })
})

describe('让 Claude 分析参考歌', () => {
  it('草稿还空着也能发，整首按行连续编号', () => {
    const r = { ...newReference('d', '示例'), sections: guessSections(RAW) }
    const t = analyzeInput(r, [])
    expect(t).toContain('1. 甲一')
    expect(t).toContain('4. 乙一')
    expect(t).toContain('还是空的')
  })
  it('按 Claude 给的起始行重新切段，已有的转折点不覆盖', () => {
    const reply = '我这样分。\n```json\n{"sections":[{"from":1,"name":"Verse 1","mood":"愤怒","turns":[{"line":2,"note":"转成自嘲"},{"line":3,"note":"不覆盖"},{"line":99,"note":"越界"}]},{"from":4,"name":"Hook","turns":[]},{"from":4,"name":"重复"},{"from":5,"name":"Outro"}]}\n```'
    const { text, marks } = parseAnalysis(reply)
    expect(text).toBe('我这样分。')
    expect(marks.map((x) => x.from)).toEqual([1, 4, 5])
    const s = guessSections(RAW)
    s[0].lines[2].turn = '我自己标的'
    const out = applyMarks(s, marks)
    expect(out.map((x) => [x.name, x.lines.length])).toEqual([['Verse 1', 3], ['Hook', 1], ['Outro', 1]])
    expect(out[0].mood).toBe('愤怒')
    expect(out[0].lines[1].turn).toBe('转成自嘲')
    expect(out[0].lines[2].turn).toBe('我自己标的')
  })
  it('回答里的 JSON 坏了也不崩', () => {
    expect(parseAnalysis('文字\n```json\n{坏').marks).toEqual([])
  })
})

describe('把自己的草稿也整理成匹配参考歌的样子', () => {
  const MESSY = '一\n\n二\n\n三\n\n四'
  it('去掉夹在词中间的空行', () => {
    expect(hasBlankInside(MESSY)).toBe(true) // 没有标题的整块算“开头”一段
    expect(hasBlankInside('[A]\n一\n\n二')).toBe(true)
    expect(tidyDraft('[A]\n一\n\n二\n\n[B]\n三\n\n')).toBe('[A]\n一\n二\n\n[B]\n三')
  })
  it('发给 Claude 的是去掉空行、连续编号的词', () => {
    const lines = draftLines(MESSY)
    expect(lines).toEqual(['一', '二', '三', '四'])
    const r = { ...newReference('d', '示例'), sections: guessSections(RAW) }
    expect(fitInput(r, lines)).toContain('4. 四')
  })
  it('按划分排好，同名的段对上', () => {
    const r = { ...newReference('d', '示例'), sections: guessSections(RAW) }
    r.sections[0].pair = -1
    const { cuts } = parseFit('好。\n```json\n{"sections":[{"name":"Verse 1","from":1},{"name":"Hook","from":4}]}\n```')
    const out = applyFit(['一', '二', '三', '四', '五'], cuts, r.sections)
    expect(out.text).toBe('[Verse 1]\n一\n二\n三\n\n[Hook]\n四\n五')
    expect(out.sections.map((x) => x.pair)).toEqual([0, 1])
  })
})
