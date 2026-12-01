// 对照填词：左边是自己正在写的草稿，右边是别人的歌（用同一个 beat 类比着写）。
// 参考歌词由使用者自己粘贴，只存在这台浏览器里，网站和代码仓库里不放任何现成的歌词。
import { kindOf, KIND_NAMES, type Kind } from './structure'

export interface RefLine {
  t: string
  /** 情感在这一句转折时写一句话，没有转折就不填 */
  turn?: string
}

export interface RefSection {
  id: string
  name: string
  /** 这一段整体的情绪，一两个词 */
  mood: string
  lines: RefLine[]
  /** 对应左边草稿的第几段（从 0 数），-1 表示左边没有对应的 */
  pair: number
}

export interface Reference {
  id: string
  /** 对照的是哪份草稿 */
  draft: string
  song: string
  artist: string
  bpm: number
  sections: RefSection[]
}

const rid = () => Math.random().toString(36).slice(2, 10)

/* ---------- 左边：把草稿按 [段落标题] 切开，改完再原样接回去 ---------- */

export interface DraftSection {
  /** 段落标题那一行，开头没有标题的部分为 null */
  head: string | null
  body: string[]
}

const HEAD = /^\s*[[【]/

export function splitDraft(text: string): DraftSection[] {
  const out: DraftSection[] = []
  for (const line of text.split('\n')) {
    if (HEAD.test(line)) out.push({ head: line, body: [] })
    else {
      if (!out.length) out.push({ head: null, body: [] })
      out[out.length - 1].body.push(line)
    }
  }
  // 开头没有内容的“无标题段”不要
  return out.length === 1 && out[0].head === null && !out[0].body.join('').trim() ? [] : out
}

export const joinDraft = (secs: DraftSection[]) => secs.flatMap((s) => (s.head === null ? s.body : [s.head, ...s.body])).join('\n')

/** 标题那一行里的名字：[Verse 1] -> Verse 1 */
export const headName = (head: string | null) => (head === null ? '开头' : head.replace(/^\s*[[【]\s*/, '').replace(/\s*[\]】]\s*$/, '').trim() || '未命名')

/** 这一段末尾是不是留了一个“段与段之间”的空行：有的话输入框里不显示它，免得按回车换行时被吞掉 */
export const hidesSep = (secs: DraftSection[], i: number) => i < secs.length - 1 && secs[i].body.length > 0 && secs[i].body[secs[i].body.length - 1].trim() === ''

/** 给输入框看的文字：除了那一个间隔空行，打出来的空行和换行都原样留着 */
export const bodyText = (secs: DraftSection[], i: number) => (hidesSep(secs, i) ? secs[i].body.slice(0, -1) : secs[i].body).join('\n')

/** 改一段的内容，段与段之间的那个空行保留；末尾打的回车不吞 */
export function setBody(secs: DraftSection[], i: number, value: string): DraftSection[] {
  const body = value.split('\n').concat(hidesSep(secs, i) ? [''] : [])
  return secs.map((s, k) => (k === i ? { ...s, body } : s))
}

/** 一段里有几行词（不算空行和括号里的备注行） */
export const countLines = (lines: string[]) => lines.filter((l) => l.trim() && !/^\s*[(（].*[)）]\s*$/.test(l)).length

/* ---------- 右边：把粘贴进来的歌词切成段 ---------- */

/** 单独一行的段落标题：[Verse 1]、【副歌】、(Hook)、Verse 2:、第二段 */
const HEADER = /^\s*(?:[[【(（]\s*([^\]】)）]{1,40}?)\s*[\]】)）]|((?:verse|hook|chorus|bridge|intro|outro|pre-?chorus|refrain|interlude|主歌|副歌|桥段|前奏|间奏|结尾)\s*\d*)\s*[:：]?)\s*$/i

const norm = (s: string) => s.toLowerCase().replace(/[\s\p{P}]/gu, '')

/** 粘贴的歌词 -> 一段一段。有标题就照标题切，没有就按空行切，再猜哪些是副歌（重复出现的段） */
export function guessSections(raw: string): RefSection[] {
  const blocks: { name: string; lines: string[] }[] = []
  let cur: { name: string; lines: string[] } | null = null
  const push = () => cur && cur.lines.length && blocks.push(cur)
  let titled = false
  for (const line of raw.replace(/\r/g, '').split('\n')) {
    const m = HEADER.exec(line)
    if (m && line.trim()) {
      push()
      cur = { name: (m[1] ?? m[2]).trim(), lines: [] }
      titled = true
    } else if (!line.trim()) {
      // 没写标题的歌词靠空行切段；写了标题的，空行只当普通空行
      if (!titled) {
        push()
        cur = null
      }
    } else {
      if (!cur) cur = { name: '', lines: [] }
      cur.lines.push(line.trim())
    }
  }
  push()

  // 没标题的歌词：重复出现的段当副歌，其余依次叫 Verse
  const key = (b: { lines: string[] }) => norm(b.lines.join(''))
  const counts = new Map<string, number>()
  blocks.forEach((b) => counts.set(key(b), (counts.get(key(b)) ?? 0) + 1))
  let v = 0
  const secs = blocks.map((b, i) => {
    let name = b.name
    if (!name) name = (counts.get(key(b)) ?? 0) > 1 ? 'Hook' : `Verse ${++v}`
    return { id: rid(), name, mood: '', lines: b.lines.map((t): RefLine => ({ t })), pair: i }
  })
  return secs
}

/** 在第 i 行前面切开：这一行起变成新的一段 */
export function splitAt(secs: RefSection[], si: number, li: number): RefSection[] {
  const s = secs[si]
  if (li <= 0 || li >= s.lines.length) return secs
  const next: RefSection = { id: rid(), name: s.name + '（续）', mood: '', lines: s.lines.slice(li), pair: -1 }
  const out = [...secs.slice(0, si), { ...s, lines: s.lines.slice(0, li) }, next, ...secs.slice(si + 1)]
  return repair(out, si + 1)
}

/** 把第 i 段并进前一段 */
export function mergeUp(secs: RefSection[], si: number): RefSection[] {
  if (si <= 0) return secs
  const prev = secs[si - 1]
  const out = [...secs.slice(0, si - 1), { ...prev, lines: [...prev.lines, ...secs[si].lines] }, ...secs.slice(si + 1)]
  return out
}

/** 新切出来的段默认对应左边下一段；其余不动 */
function repair(secs: RefSection[], at: number): RefSection[] {
  const prev = secs[at - 1].pair
  const taken = new Set(secs.map((s, i) => (i === at ? -2 : s.pair)))
  const want = prev >= 0 ? prev + 1 : -1
  return secs.map((s, i) => (i === at ? { ...s, pair: want >= 0 && !taken.has(want) ? want : -1 } : s))
}

export const turnsOf = (secs: RefSection[]) => secs.flatMap((s, si) => s.lines.flatMap((l, li) => (l.turn ? [{ si, li, turn: l.turn, text: l.t }] : [])))

/** 写成文字给 Claude 看：段落、每段行数、情绪、转折点，加上左边的行数对比 */
export function describeCompare(r: Reference, mine: DraftSection[]): string {
  const rows = r.sections.map((s, i) => {
    const m = s.pair >= 0 ? mine[s.pair] : undefined
    const turns = s.lines.flatMap((l, li) => (l.turn ? [`第 ${li + 1} 行「${l.t}」：${l.turn}`] : []))
    return [
      `${i + 1}. ${s.name}（${kindName(s.name)}）参考 ${s.lines.length} 行${s.mood ? '，情绪：' + s.mood : ''}；${m ? `对应我的「${headName(m.head)}」，现在写了 ${countLines(m.body)} 行` : '我这边还没有对应的段'}`,
      ...turns.map((t) => '   转折点 ' + t),
    ].join('\n')
  })
  return `我想用同一个 beat 照着${r.artist ? r.artist + '的' : ''}《${r.song || '这首歌'}》${r.bpm ? `（约 ${r.bpm} BPM）` : ''}类比着填词。参考歌曲的结构、我标出的情感转折点，和我这边的对应情况：\n${rows.join('\n')}`
}

export const kindName = (name: string): string => KIND_NAMES[kindOf(name) as Kind]

export const newReference = (draft: string, song = '', artist = ''): Reference => ({ id: rid(), draft, song, artist, bpm: 0, sections: [] })

/* ---------- 让 Claude 分析参考歌 ---------- */

const ANALYZE_RULES = `你是一个说唱写词搭档。作者是刚开始写说唱的新手，用中文写词，正在用“对照填词”页：她用同一个 beat，照着一首参考歌的结构类比着填自己的词。参考歌词是她自己粘贴进来的。网站不会可靠地分段，分段是你的活：请你按歌词内容、重复和情绪，把整首歌划分成 intro / verse / hook / bridge / outro 等段落。

下面的歌词整首按行编号（行号从 1 连续数到最后，不分段）。网站的初步切分只是粗略参考，常常是错的，不要被它限制。

请只做分析，不替她写词，也不要大段引用歌词，指到某一行时说行号就够了：
1. 说你怎么划分：每段从第几行到第几行、叫什么。重复出现的段（hook）要点明哪几处是同一段。
2. 每一段的情绪和在歌里的作用，一两句话。
3. 情感转折点：情绪在哪一行变了，从什么变成什么。
4. 如果她的草稿已经有内容，最后用两三句说她这边和参考的对应情况；草稿是空的就不用提。
不确定的地方直说不确定，不要编。如果你不认识这首歌，就只根据下面的词来分析。用中文，像朋友聊天一样说人话，简短。不要用 Markdown 符号（不要 #、**、列表符号），需要分点就换行。

回答最后必须附一个 \`\`\`json 代码块，网站会按它直接把歌词切好段并标好，作者一键采用：
{"sections":[{"from":1,"name":"Verse 1","mood":"回忆、压抑","turns":[{"line":13,"note":"从叙事转成内心挣扎"}]},{"from":45,"name":"Hook","mood":"硬撑","turns":[]}]}
sections 按歌里的顺序排，覆盖整首歌，from 是这一段从第几行开始（行号就是下面歌词前面的编号，整首连续数），每一段到下一段的 from 之前结束，最后一段到最后一行。name 用 Intro、Verse 1、Pre-hook、Hook、Bridge、Verse 2、Outro 这样的写法。mood 是这一段整体的情绪，一两个词。turns 里 line 同样是整首的行号，note 一句话说情绪怎么转。没有转折就给空数组，只标你有把握的。`

/** 参考歌所有行，不分段，带整首连续的行号 */
export const allLines = (secs: RefSection[]) => secs.flatMap((s) => s.lines)

/** 发给 Claude 的内容：规则 + 整首带行号的歌词 + 网站现在的切分（仅供参考）+ 她的草稿（可能还是空的） */
export function analyzeInput(r: Reference, mine: DraftSection[]): string {
  const lines = allLines(r.sections)
  const body = lines.map((l, i) => `${i + 1}. ${l.t}${l.turn ? '  ←作者标的转折：' + l.turn : ''}`).join('\n')
  let at = 1
  const cur = r.sections.map((s) => {
    const t = `${s.name}：第 ${at}-${at + s.lines.length - 1} 行`
    at += s.lines.length
    return t
  }).join('；')
  const draft = joinDraft(mine).trim()
  return `${ANALYZE_RULES}\n\n参考歌：${r.artist ? r.artist + ' ' : ''}《${r.song || '未填歌名'}》${r.bpm ? `，约 ${r.bpm} BPM` : ''}（共 ${lines.length} 行）\n<<<\n${body}\n>>>\n\n网站现在的初步切分（很可能不对，仅供参考）：${cur}\n\n作者自己的草稿：\n<<<\n${draft || '（还是空的，她打算先看参考歌的分段再慢慢填）'}\n>>>`
}

export interface Mark {
  from: number
  name?: string
  mood?: string
  turns: { line: number; note: string }[]
}

/** 回答拆成给人看的文字和可采用的分段标注 */
export function parseAnalysis(raw: string): { text: string; marks: Mark[] } {
  const m = /```json\s*([\s\S]*?)(```|$)/.exec(raw)
  const text = raw.replace(/```json[\s\S]*$/, '').trim()
  if (!m) return { text, marks: [] }
  try {
    const j = JSON.parse(m[1]) as { sections?: Partial<Mark>[] }
    const marks = (j.sections ?? [])
      .filter((s) => Number.isInteger(s.from) && (s.from as number) >= 1)
      .map((s) => ({
        from: s.from as number,
        name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : undefined,
        mood: typeof s.mood === 'string' ? s.mood.trim() : undefined,
        turns: (Array.isArray(s.turns) ? s.turns : []).filter((t) => Number.isInteger(t?.line) && typeof t.note === 'string' && t.note.trim()).map((t) => ({ line: t.line, note: t.note.trim() })),
      }))
      .sort((a, b) => a.from - b.from)
      .filter((x, i, all) => i === 0 || x.from !== all[i - 1].from)
    return { text, marks }
  } catch {
    return { text, marks: [] }
  }
}

/** 采用 Claude 的划分：整首歌按它给的起始行重新切段，情绪、转折点标上；作者自己已标的转折点不覆盖 */
export function applyMarks(secs: RefSection[], marks: Mark[]): RefSection[] {
  const lines = allLines(secs)
  if (!marks.length || !lines.length) return secs
  const starts = marks.map((m) => Math.min(Math.max(m.from, 1), lines.length))
  starts[0] = 1
  return marks.map((mk, i) => {
    const a = starts[i] - 1
    const b = i + 1 < marks.length ? starts[i + 1] - 1 : lines.length
    return {
      id: rid(),
      name: mk.name ?? `第 ${i + 1} 段`,
      mood: mk.mood ?? '',
      pair: i,
      lines: lines.slice(a, b).map((l, j) => {
        const t = mk.turns.find((x) => x.line === a + j + 1)
        return t && l.turn === undefined ? { ...l, turn: t.note } : l
      }),
    }
  }).filter((s) => s.lines.length)
}

/* ---------- 把自己的草稿也整理成和参考歌匹配的样子 ---------- */

/** 去掉每段里的空行（括号备注行保留），段与段之间留一个空行 */
export function tidyDraft(text: string): string {
  const secs = splitDraft(text).map((s) => ({ ...s, body: s.body.filter((l) => l.trim() !== '') }))
  return secs.map((s) => joinDraft([s])).join('\n\n')
}

/** 草稿里有没有夹在词中间的空行 */
export const hasBlankInside = (text: string) => splitDraft(text).some((s) => s.body.join('\n').replace(/\n+$/, '').split('\n').some((l, _i, all) => l.trim() === '' && all.length > 1))

/** 草稿里除了标题和空行外的所有行（带行号发给 Claude 用），标题不算 */
export const draftLines = (text: string) => text.split('\n').filter((l) => l.trim() !== '' && !HEAD.test(l)).map((l) => l.trim())

const FIT_RULES = `你是一个说唱写词搭档。作者是刚开始写说唱的新手，用中文写词，正在用“对照填词”页：她用同一个 beat，照着一首参考歌类比着填自己的词。参考歌的分段她已经定好了（见下）。她自己的词写在一起，没有分段（或分得和参考对不上），请你帮她把自己的词也划分成和参考歌对应的段落。

要求：
- 按她这些词的内容、情绪和意思来划，不要为了凑行数硬拆，意思优先。参考歌每段的行数只是节奏上的参照，可以多也可以少，如果她写多了或少了，你在文字里简短说一下。
- 段落名字沿用参考歌的名字，顺序也一样，但她还没写到的段落可以不出现；她的词比参考歌更长时，多出来的部分放进最贴近的那一段，或者额外加一段，名字自己起（如 Verse 2 续）。
- 只划分，不改她任何一个字，不替她写词。
用中文，像朋友聊天一样说人话，简短，不要用 Markdown 符号。
回答最后必须附一个 \`\`\`json 代码块：{"sections":[{"name":"Verse 1","from":1},{"name":"Hook","from":41}]}
from 是这一段从她的第几行开始（行号就是下面“我的词”前面的编号，空行已经去掉，整首连续数），每一段到下一段的 from 之前结束，最后一段到最后一行。`

export function fitInput(r: Reference, lines: string[]): string {
  const ref = r.sections.map((s, i) => `${i + 1}. ${s.name}：${s.lines.length} 行${s.mood ? '，情绪：' + s.mood : ''}${s.lines.some((l) => l.turn) ? '；转折点：' + s.lines.map((l, j) => (l.turn ? `第 ${j + 1} 行${l.turn}` : '')).filter(Boolean).join('、') : ''}`).join('\n')
  return `${FIT_RULES}\n\n参考歌的分段（${r.artist ? r.artist + ' ' : ''}《${r.song || '未填歌名'}》）：\n${ref}\n\n我的词（共 ${lines.length} 行）：\n<<<\n${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}\n>>>`
}

export interface Cut {
  name: string
  from: number
}

export function parseFit(raw: string): { text: string; cuts: Cut[] } {
  const m = /```json\s*([\s\S]*?)(```|$)/.exec(raw)
  const text = raw.replace(/```json[\s\S]*$/, '').trim()
  if (!m) return { text, cuts: [] }
  try {
    const j = JSON.parse(m[1]) as { sections?: Partial<Cut>[] }
    const cuts = (j.sections ?? [])
      .filter((s) => Number.isInteger(s.from) && (s.from as number) >= 1 && typeof s.name === 'string' && s.name.trim())
      .map((s) => ({ name: (s.name as string).trim(), from: s.from as number }))
      .sort((a, b) => a.from - b.from)
      .filter((x, i, all) => i === 0 || x.from !== all[i - 1].from)
    return { text, cuts }
  } catch {
    return { text, cuts: [] }
  }
}

/** 按划分把她的词排成一段一段（每段前加 [标题]，没有空行，段间空一行），同时把参考歌每段对到同名的草稿段 */
export function applyFit(lines: string[], cuts: Cut[], ref: RefSection[]): { text: string; sections: RefSection[] } {
  if (!cuts.length || !lines.length) return { text: lines.join('\n'), sections: ref }
  const starts = cuts.map((c) => Math.min(c.from, lines.length))
  starts[0] = 1
  const blocks = cuts.map((c, i) => `[${c.name}]\n${lines.slice(starts[i] - 1, i + 1 < cuts.length ? starts[i + 1] - 1 : lines.length).join('\n')}`)
  // 按名字对上；没对上的先不配，免得和别的段抢同一段草稿
  const used = new Set<number>()
  const sections = ref.map((s) => {
    const k = cuts.findIndex((c, i) => !used.has(i) && c.name.toLowerCase() === s.name.toLowerCase())
    if (k >= 0) used.add(k)
    return { ...s, pair: k }
  })
  return { text: blocks.join('\n\n'), sections }
}
