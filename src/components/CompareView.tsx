import { useEffect, useMemo, useRef, useState } from 'react'
import { errorText, getSample, type Sample } from '../lib/ai'
import { analyze as rhymeCheck, NOTE } from '../lib/analyze'
import type { Mode } from '../lib/rhyme'
import { colorOf } from '../lib/palette'
import { analyzeInput, applyFit, applyMarks, draftLines, fitInput, hasBlankInside, parseFit, tidyDraft, parseAnalysis, bodyText, countLines, guessSections, headName, joinDraft, kindName, mergeUp, newReference, setBody, splitAt, splitDraft, turnsOf, type Reference, type RefSection } from '../lib/compare'

interface Props {
  draftId: string
  draftTitle: string
  text: string
  setText: (t: string) => void
  list: Reference[]
  setList: (f: (l: Reference[]) => Reference[]) => void
  setBpm: (b: number) => void
  /** 改写草稿之前先把现在的样子存一份备份 */
  backup: () => void
  mode: Mode
  isWord?: (w: string) => boolean
}

/** 一行字按押韵组拆成一段段，同组同色 */
function Colored({ text, marks }: { text: string; marks?: number[] }) {
  const out: { t: string; g: number }[] = []
  for (let i = 0; i < text.length; i++) {
    const g = marks?.[i] ?? -1
    const last = out[out.length - 1]
    if (last && last.g === g) last.t += text[i]
    else out.push({ t: text[i], g })
  }
  return (
    <>
      {out.map((o, k) => o.g === NOTE ? <span key={k} className="note">{o.t}</span> : o.g < 0 ? <span key={k}>{o.t}</span> : <span key={k} className="rh" style={{ color: colorOf(o.g), borderBottomColor: colorOf(o.g) }}>{o.t}</span>)}
    </>
  )
}

/** 带韵脚颜色的输入框：透明的输入框叠在着色层上 */
function Tinted({ value, marks, rows, onChange }: { value: string; marks: number[][]; rows: number; onChange: (v: string) => void }) {
  return (
    <div className="tinted">
      <pre className="tinted-back" aria-hidden>
        {value.split('\n').map((l, i) => <div key={i}>{l === '' ? '\u200b' : <Colored text={l} marks={marks[i]} />}</div>)}
      </pre>
      <textarea value={value} rows={rows} wrap="off" spellCheck={false} placeholder="照着右边每一行的位置，写自己的" onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

/** 对照填词：左边是自己正在写的，右边是参考歌（词由自己粘贴），按段落一一对齐，参考歌里的情感转折点标出来 */
export function CompareView({ draftId, draftTitle, text, setText, list, setList, setBpm, backup, mode, isWord }: Props) {
  const mine = list.filter((r) => r.draft === draftId)
  const [pickId, setPickId] = useState('')
  const ref = mine.find((r) => r.id === pickId) ?? mine[0]
  const [raw, setRaw] = useState('')
  const [sample, setSample] = useState<Sample | null | undefined>(undefined)
  const [out, setOut] = useState<{ id: string; text: string; marks: ReturnType<typeof parseAnalysis>['marks']; busy: boolean; err: string; applied: boolean } | null>(null)
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => {
    let alive = true
    void getSample().then((s) => alive && setSample(() => s))
    return () => { alive = false }
  }, [])
  const [fit, setFit] = useState<{ id: string; text: string; cuts: ReturnType<typeof parseFit>['cuts']; busy: boolean; err: string; applied: boolean } | null>(null)
  const [again, setAgain] = useState(false)
  const [del, setDel] = useState(false)
  const secs = useMemo(() => splitDraft(text), [text])

  // 韵脚检查：参考歌整首一起算（同一个韵同一个颜色），左边草稿也一样
  const refMarks = useMemo(() => {
    if (!ref?.sections.length) return [] as number[][][]
    const t = ref.sections.map((x) => `[${x.name}]\n${x.lines.map((l) => l.t).join('\n')}`).join('\n')
    const a = rhymeCheck(t, { mode, maxPerLine: 0, barSeconds: 2, isWord })
    let k = 0
    return ref.sections.map((x) => { k++; return x.lines.map(() => a.lines[k++]?.marks ?? []) })
  }, [ref?.sections, mode, isWord])
  const myMarks = useMemo(() => {
    const a = rhymeCheck(text, { mode, maxPerLine: 0, barSeconds: 2, isWord })
    let k = 0
    return secs.map((x) => { k += x.head === null ? 0 : 1; const m = x.body.map(() => a.lines[k++]?.marks ?? []); return m })
  }, [text, secs, mode, isWord])
  const patch = (f: (r: Reference) => Reference) => ref && setList((l) => l.map((r) => (r.id === ref.id ? f(r) : r)))
  const setSecs = (f: (s: RefSection[]) => RefSection[]) => patch((r) => ({ ...r, sections: f(r.sections) }))
  const patchSec = (i: number, p: Partial<RefSection>) => setSecs((s) => s.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const patchLine = (si: number, li: number, turn: string | undefined) =>
    setSecs((s) => s.map((x, k) => (k === si ? { ...x, lines: x.lines.map((l, j) => (j === li ? { ...l, turn } : l)) } : x)))

  const create = () => {
    const r = newReference(draftId)
    setList((l) => [...l, r])
    setPickId(r.id)
    setRaw('')
  }

  // 一段草稿只能对一段参考：重复认领的，后面的当没有对应，免得两处联动
  const pairs = useMemo(() => {
    const seen = new Set<number>()
    return (ref?.sections ?? []).map((s) => (s.pair >= 0 && s.pair < secs.length && !seen.has(s.pair) ? (seen.add(s.pair), s.pair) : -1))
  }, [ref?.sections, secs.length])
  const paired = new Set(pairs.filter((p) => p >= 0))
  const loose = secs.map((_, i) => i).filter((i) => !paired.has(i))
  const turns = ref ? turnsOf(ref.sections) : []

  /** 让 Claude 分析参考歌：直接在这一页显示结果，不跳走。还没切段就先切 */
  const analyze = async (preset?: RefSection[]) => {
    if (!ref || !sample || out?.busy) return
    const r = preset ? { ...ref, sections: preset } : ref
    if (preset) patch((x) => ({ ...x, sections: preset }))
    ctl.current = new AbortController()
    setOut({ id: ref.id, text: '', marks: [], busy: true, err: '', applied: false })
    let answer = ''
    let err = ''
    try {
      const res = await sample(analyzeInput(r, secs), { cache: false, signal: ctl.current.signal, onText: ({ text: t }) => setOut((o) => o && { ...o, text: parseAnalysis(t).text }) })
      answer = res.text
    } catch (e) {
      const x = e as { code?: string; text?: string }
      answer = x.text ?? ''
      if (x.code !== 'cancelled') err = errorText(x.code)
    }
    const p = parseAnalysis(answer)
    setOut({ id: r.id, text: p.text, marks: p.marks, busy: false, err, applied: false })
  }

  /** 让 Claude 把自己的词按参考歌的段落划分 */
  const fitDraft = async () => {
    if (!ref || !sample || fit?.busy) return
    const lines = draftLines(text)
    if (!lines.length) return
    ctl.current = new AbortController()
    setFit({ id: ref.id, text: '', cuts: [], busy: true, err: '', applied: false })
    let answer = ''
    let err = ''
    try {
      const res = await sample(fitInput(ref, lines), { cache: false, signal: ctl.current.signal, onText: ({ text: t }) => setFit((o) => o && { ...o, text: parseFit(t).text }) })
      answer = res.text
    } catch (e) {
      const x = e as { code?: string; text?: string }
      answer = x.text ?? ''
      if (x.code !== 'cancelled') err = errorText(x.code)
    }
    const p = parseFit(answer)
    setFit({ id: ref.id, text: p.text, cuts: p.cuts, busy: false, err, applied: false })
  }

  const addToDraft = (name: string) => setText((text.trim() ? text.replace(/\n*$/, '\n\n') : '') + `[${name}]\n`)

  return (
    <div className="cmp">
      <div className="cmp-top">
        <h2>对照填词</h2>
        <select value={ref?.id ?? ''} onChange={(e) => setPickId(e.target.value)} disabled={!mine.length}>
          {!mine.length && <option value="">还没有参考歌</option>}
          {mine.map((r) => (
            <option key={r.id} value={r.id}>{r.song || '未命名'}{r.artist ? ' · ' + r.artist : ''}</option>
          ))}
        </select>
        <button onClick={create}>新建参考歌</button>
        {ref && (del ? (
          <>
            <button onClick={() => { setList((l) => l.filter((r) => r.id !== ref.id)); setPickId(''); setDel(false) }}>确定删除</button>
            <button onClick={() => setDel(false)}>取消</button>
          </>
        ) : (
          <button onClick={() => setDel(true)}>删掉这首参考</button>
        ))}
        <span className="muted">用同一个 beat，左边写自己的，右边照着参考歌的段落和情绪走向类比着填。</span>
      </div>

      {!ref && (
        <p className="muted">
          点「新建参考歌」，填上歌名，把参考歌的歌词自己粘贴进来，网站帮你按 verse / hook 切段。歌词只存在你这台浏览器里，网站和代码仓库里都不放现成的歌词。
        </p>
      )}

      {ref && (
        <>
          <div className="row cmp-meta">
            <input value={ref.song} onChange={(e) => patch((r) => ({ ...r, song: e.target.value }))} placeholder="参考歌名" />
            <input value={ref.artist} onChange={(e) => patch((r) => ({ ...r, artist: e.target.value }))} placeholder="歌手" />
            <label>
              速度 <input type="number" min={0} max={240} value={ref.bpm || ''} onChange={(e) => patch((r) => ({ ...r, bpm: Number(e.target.value) || 0 }))} style={{ width: 70 }} placeholder="BPM" /> BPM
            </label>
            <button disabled={ref.bpm < 60 || ref.bpm > 180} onClick={() => setBpm(ref.bpm)} title="把底部节拍器调成这个速度，用它的拍子写">用这个速度打拍子</button>
            <button className="primary" disabled={!sample || !!out?.busy || (!ref.sections.length && !raw.trim())} onClick={() => void analyze(ref.sections.length ? undefined : guessSections(raw))} title={sample === null ? '这里没有接 Claude' : '只需要参考歌词，自己的词还空着也行'}>
              {out?.busy ? 'Claude 正在看…' : '让 Claude 分析这首参考歌'}
            </button>
            {ref.sections.length > 0 && hasBlankInside(text) && (
              <button onClick={() => { backup(); setText(tidyDraft(text)) }} title="去掉我写的词中间的空行，段与段之间留一个空行；改之前自动存一份备份">去掉我草稿里的空行</button>
            )}
            {ref.sections.length > 0 && draftLines(text).length > 0 && (
              <button disabled={!sample || !!fit?.busy} onClick={() => void fitDraft()} title="让 Claude 把我写的词也分成和参考歌对应的段，并去掉空行">
                {fit?.busy ? 'Claude 正在分…' : '让 Claude 把我的词也分好段'}
              </button>
            )}
          </div>

          {fit && fit.id === ref.id && (fit.busy || fit.text || fit.err) && (
            <div className="cmp-ai">
              <div className="row">
                <b>Claude 对我的词的划分</b>
                {fit.busy && <button onClick={() => ctl.current?.abort()}>停止</button>}
                {!fit.busy && fit.cuts.length > 0 && (
                  <button
                    className="primary"
                    disabled={fit.applied}
                    onClick={() => {
                      const r = applyFit(draftLines(text), fit.cuts, ref.sections)
                      backup()
                      setText(r.text)
                      setSecs(() => r.sections)
                      setFit({ ...fit, applied: true })
                    }}
                    title="按这个划分重排我的草稿：加上 [段落名] 标题，去掉空行，对上参考歌的段。改之前自动存一份备份"
                  >
                    {fit.applied ? '已采用' : '一键采用：把我的草稿排成这样'}
                  </button>
                )}
                {!fit.busy && <button className="link" onClick={() => setFit(null)}>收起</button>}
              </div>
              {fit.text && <div className="cmp-ai-text">{fit.text}</div>}
              {fit.err && <p className="review-error">{fit.err}</p>}
            </div>
          )}

          {out && out.id === ref.id && (out.busy || out.text || out.err) && (
            <div className="cmp-ai">
              <div className="row">
                <b>Claude 的分析</b>
                {out.busy && <button onClick={() => ctl.current?.abort()}>停止</button>}
                {!out.busy && out.marks.length > 0 && (
                  <button className="primary" disabled={out.applied} onClick={() => { setSecs((all) => applyMarks(all, out.marks)); setOut({ ...out, applied: true }) }}>
                    {out.applied ? '已采用' : '一键采用这些情绪和转折点标注'}
                  </button>
                )}
                {!out.busy && <button className="link" onClick={() => setOut(null)}>收起</button>}
              </div>
              {out.text && <div className="cmp-ai-text">{out.text}</div>}
              {out.err && <p className="review-error">{out.err}</p>}
            </div>
          )}

          {!ref.sections.length ? (
            <div className="cmp-paste">
              <textarea
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                placeholder={'把参考歌的歌词粘贴到这里。\n有 [Verse 1]、[Hook] 这样的标题就照标题切，没有就按空行切，重复出现的段当 Hook。切完还能手动调。'}
                rows={10}
              />
              <div className="row">
                <button className="primary" disabled={!raw.trim()} onClick={() => { patch((r) => ({ ...r, sections: guessSections(raw) })); setRaw('') }}>
                  切分段落
                </button>
                <span className="muted">粘贴的歌词只保存在这台浏览器里。</span>
              </div>
            </div>
          ) : (
            <>
              <div className="cmp-arc" title="参考歌每一段的情绪和转折点">
                {ref.sections.map((s, i) => (
                  <a key={s.id} href={`#cmp-${s.id}`} className={'arc-chip k-' + kindName(s.name)}>
                    <b>{s.name}</b>
                    {s.mood && <i>{s.mood}</i>}
                    {s.lines.some((l) => l.turn) && <span>⚑{s.lines.filter((l) => l.turn).length}</span>}
                    {i < ref.sections.length - 1 && <em>›</em>}
                  </a>
                ))}
                <span className="muted">{turns.length ? `${turns.length} 个转折点` : '点歌词行右边的 ⚑ 标出情感转折点'}</span>
              </div>

              <div className="cmp-head">
                <div>我的草稿 · {draftTitle || '未命名'}</div>
                <div>参考 · {ref.song || '未命名'}{ref.artist ? ' · ' + ref.artist : ''}</div>
              </div>

              {ref.sections.map((s, si) => {
                const pr = pairs[si]
                const m = pr >= 0 ? secs[pr] : undefined
                const mineN = m ? countLines(m.body) : 0
                const diff = mineN - s.lines.length
                return (
                  <section className="cmp-row" key={s.id} id={'cmp-' + s.id}>
                    <div className="cmp-left">
                      {m ? (
                        <>
                          <div className="cmp-title">
                            <b>{headName(m.head)}</b>
                            <span className={'cmp-n' + (m && mineN && diff === 0 ? ' ok' : '')}>
                              {mineN} / {s.lines.length} 行{mineN && diff !== 0 ? (diff < 0 ? `，还差 ${-diff} 行` : `，多了 ${diff} 行`) : ''}
                            </span>
                          </div>
                          <Tinted value={bodyText(secs, pr)} marks={myMarks[pr] ?? []} rows={Math.max(s.lines.length, mineN + 1, 3)} onChange={(v) => setText(joinDraft(setBody(secs, pr, v)))} />
                        </>
                      ) : (
                        <div className="cmp-none">
                          <p className="muted">左边草稿里还没有对应的段。</p>
                          <button onClick={() => { addToDraft(s.name); patchSec(si, { pair: secs.length }) }}>在草稿末尾新建「{s.name}」</button>
                        </div>
                      )}
                    </div>
                    <div className="cmp-right">
                      <div className="cmp-title">
                        <input className="nm" value={s.name} onChange={(e) => patchSec(si, { name: e.target.value })} aria-label="段落名" />
                        <small>{kindName(s.name)}</small>
                        <input className="mood" value={s.mood} onChange={(e) => patchSec(si, { mood: e.target.value })} placeholder="这段的情绪" aria-label="这段的情绪" />
                        <select value={pr} onChange={(e) => { const v = Number(e.target.value); setSecs((all) => all.map((x, k) => (k === si ? { ...x, pair: v } : v >= 0 && x.pair === v ? { ...x, pair: -1 } : x))) }} title="对应左边草稿的哪一段">
                          <option value={-1}>左边：没有对应</option>
                          {secs.map((x, i) => (
                            <option key={i} value={i}>左边：{headName(x.head)}</option>
                          ))}
                        </select>
                        {si > 0 && <button className="link" onClick={() => setSecs((all) => mergeUp(all, si))} title="把这一段并进上一段">并入上段</button>}
                      </div>
                      <ol className="cmp-lines">
                        {s.lines.map((l, li) => (
                          <li key={li} className={l.turn !== undefined ? 'turn' : ''}>
                            {li > 0 && (
                              <button className="cut" onClick={() => setSecs((all) => splitAt(all, si, li))} title="从这一行起切成新的一段">✂ 在这里切段</button>
                            )}
                            {l.turn !== undefined && (
                              <input className="turn-note" autoFocus={l.turn === ''} value={l.turn} onChange={(e) => patchLine(si, li, e.target.value)} placeholder="情绪在这里怎么转？例如：从愤怒转成自嘲" />
                            )}
                            <div className="ln">
                              <span className="no">{li + 1}</span>
                              <span className="t"><Colored text={l.t} marks={refMarks[si]?.[li]} /></span>
                              <button
                                className={'flag' + (l.turn !== undefined ? ' on' : '')}
                                onClick={() => patchLine(si, li, l.turn !== undefined ? undefined : '')}
                                title={l.turn !== undefined ? '取消转折点' : '标成情感转折点'}
                                aria-pressed={l.turn !== undefined}
                              >
                                ⚑
                              </button>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  </section>
                )
              })}

              {loose.map((i) => (
                <section className="cmp-row" key={'l' + i}>
                  <div className="cmp-left">
                    <div className="cmp-title"><b>{headName(secs[i].head)}</b><span className="cmp-n">{countLines(secs[i].body)} 行</span></div>
                    <Tinted value={bodyText(secs, i)} marks={myMarks[i] ?? []} rows={Math.max(3, countLines(secs[i].body) + 1)} onChange={(v) => setText(joinDraft(setBody(secs, i, v)))} />
                  </div>
                  <div className="cmp-right cmp-none"><p className="muted">参考歌里没有对着这一段的。想对上，在上面某段右边的「左边：…」里选它。</p></div>
                </section>
              ))}

              <div className="row">
                {again ? (
                  <>
                    <span className="muted">会清掉现在的切分和转折点，</span>
                    <button onClick={() => { patch((r) => ({ ...r, sections: [] })); setAgain(false) }}>确定重来</button>
                    <button onClick={() => setAgain(false)}>取消</button>
                  </>
                ) : (
                  <button onClick={() => setAgain(true)}>重新粘贴歌词</button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}
