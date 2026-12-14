/**
 * Concours par tables (ex. Nejmatou Lakoum) : chaque table est un studio.
 *   /v/:id?t=3            téléphone (QR code posé sur la table 3)
 *   /v/:id/pilote?k=clé   page de l'animateur
 *   /v/:id/ecran?k=clé    écran projeté (compteur, puis révélation des gagnants)
 *   /v/:id/qr?k=clé       les QR codes des tables, à imprimer
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import {
  contestApi,
  knownSessions,
  rememberSession,
  serverNow,
  syncClock,
  timerLeft,
  usePoll,
  type ContestScreenData,
  type Ranked,
} from '../lib/contest'
import { autoUnlock, cymbal, drumRoll } from '../lib/drums'
import { Canvas, Slide, Stage, Wheel, SPIN_MS, currentStep, fmt, showSteps, useShowMusic, useTick } from './ContestShow'

function useContestTheme() {
  useEffect(() => {
    document.body.classList.add('contest-body')
    return () => document.body.classList.remove('contest-body')
  }, [])
}

// ---------------------------------------------------------------- téléphone

export function ContestVote() {
  useContestTheme()
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const table = Number(params.get('t'))
  const [data, refresh] = usePoll(() => contestApi.get(id), 3000, [id])
  const nameStore = `contest-name-${id}`
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem(nameStore) ?? ''
    } catch {
      return ''
    }
  })
  const [nameOk, setNameOk] = useState(() => name.trim().length >= 2)
  const [step, setStep] = useState(0)
  const [votes, setVotes] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (data === undefined) return <div className="phone center"><span className="spinner" /></div>
  if (data === null) return <div className="phone"><p>Ce vote n’existe pas. Scannez le QR code posé sur votre table.</p></div>

  const own = data.studios.find((s) => s.table === table)
  const header = (
    <div className="contest-head">
      <div className="contest-title">{data.title}</div>
      {own && <div className="muted">Table {own.table} · {own.name}</div>}
    </div>
  )
  if (!own) return <div className="phone">{header}<p>Scannez le QR code posé sur <b>votre</b> table pour voter.</p></div>

  if (data.me) {
    const studio = (t: number) => data.studios.find((s) => s.table === t)?.name ?? `Studio ${t}`
    return (
      <div className="phone">
        {header}
        <div className="feedback ok">
          <div className="big">🎬</div>
          <h3>Merci {data.me.name.split(' ')[0]} !</h3>
          <p className="muted">Votre vote est enregistré.</p>
        </div>
        <div className="card stack">
          {data.categories.map((c) => (
            <div key={c.id}>
              <div className="muted">{c.label}</div>
              <b>{studio(data.me!.votes[c.id])}</b>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!nameOk)
    return (
      <div className="phone">
        {header}
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault()
            try {
              localStorage.setItem(nameStore, name.trim())
            } catch {
              /* rien */
            }
            setNameOk(true)
          }}
        >
          <h2>Votre prénom et votre nom</h2>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. : Sara Bennani" autoFocus />
          <button className="btn btn-primary btn-lg" disabled={name.trim().length < 2}>
            Continuer
          </button>
        </form>
      </div>
    )

  if (data.phase === 'wait')
    return (
      <div className="phone">
        {header}
        <div className="feedback">
          <div className="big">🍿</div>
          <h3>Bonjour {name.trim().split(' ')[0]} !</h3>
          <p className="muted">Le vote ouvre bientôt. Gardez cette page ouverte.</p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => setNameOk(false)}>
          Corriger mon nom
        </button>
      </div>
    )
  if (data.phase === 'closed')
    return (
      <div className="phone">
        {header}
        <div className="feedback">
          <div className="big">🎞️</div>
          <h3>Le vote est terminé</h3>
          <p className="muted">Place aux résultats, sur l’écran !</p>
        </div>
      </div>
    )

  const others = data.studios.filter((s) => s.table !== table)
  const cats = data.categories
  const studio = (t: number) => data.studios.find((s) => s.table === t)?.name ?? ''

  const goTo = (n: number) => {
    setStep(n)
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }
  // les 3 étapes en haut de l'écran : faites ✓, en cours, à venir
  const stepper = (
    <div className="contest-steps">
      {cats.map((c, i) => (
        <div key={c.id} className={`contest-step${i === step ? ' now' : votes[c.id] && i < step ? ' done' : ''}`}>
          <span className="contest-step-dot">{i < step && votes[c.id] ? '✓' : i + 1}</span>
          <span className="contest-step-label">{c.label.replace(/^Meilleure? /, '')}</span>
        </div>
      ))}
    </div>
  )

  if (step < cats.length) {
    const cat = cats[step]
    const next = cats[step + 1]
    return (
      <div className="phone">
        {header}
        {stepper}
        <div key={cat.id} className="contest-question">
          {step > 0 && <div className="contest-saved">✓ {cats[step - 1].label} : {studio(votes[cats[step - 1].id])}</div>}
          <div className="contest-q-step">
            Étape {step + 1} sur {cats.length}
          </div>
          <h2 className="contest-q-title">
            {cat.emoji} {cat.label}
          </h2>
          {cat.question && <p className="muted">{cat.question}</p>}
        </div>
        <div className="opt-list">
          {others.map((s) => (
            <button
              key={s.table}
              className={`opt-btn${votes[cat.id] === s.table ? ' selected' : ''}`}
              onClick={() => setVotes({ ...votes, [cat.id]: s.table })}
            >
              <span className="contest-num">{s.table}</span>
              {s.name}
            </button>
          ))}
        </div>
        <div className="contest-next">
          {step > 0 && (
            <button className="btn" onClick={() => goTo(step - 1)}>
              ←
            </button>
          )}
          <button className="btn btn-primary btn-lg grow" disabled={!votes[cat.id]} onClick={() => goTo(step + 1)}>
            {next ? `Suivant : ${next.label} →` : 'Voir mon vote →'}
          </button>
        </div>
      </div>
    )
  }

  const send = async () => {
    setBusy(true)
    setError('')
    try {
      await contestApi.vote(id, { table, name: name.trim(), votes })
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }
  return (
    <div className="phone">
      {header}
      <h2>Votre vote</h2>
      <div className="card stack">
        {cats.map((c, i) => (
          <div key={c.id} className="row">
            <div className="grow">
              <div className="muted">{c.label}</div>
              <b>{studio(votes[c.id])}</b>
            </div>
            <button className="btn btn-sm" onClick={() => goTo(i)}>
              Modifier
            </button>
          </div>
        ))}
      </div>
      <button className="btn btn-primary btn-lg" disabled={busy} onClick={send}>
        {busy ? '…' : 'Valider mon vote'}
      </button>
      <p className="muted center">Une fois validé, le vote est définitif.</p>
      {error && <p className="err">⚠️ {error}</p>}
    </div>
  )
}

// ---------------------------------------------------------------- pilotage

export function ContestPilot() {
  useContestTheme()
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  const [data, refresh] = usePoll(() => contestApi.admin(id, key).then((d) => (syncClock(d.now), d)), 2000, [id, key])
  const [names, setNames] = useState<Record<number, string> | null>(null)
  const [saved, setSaved] = useState(false)
  const [expectedDraft, setExpectedDraft] = useState<string | null>(null)
  const [locked, setLocked] = useState(false)
  const [error, setError] = useState('')
  const [loop, setLoop] = useState(false)
  const [uploading, setUploading] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  useTick(500)

  useEffect(() => {
    if (data && names === null) setNames(Object.fromEntries(data.studios.map((s) => [s.table, s.name])))
    if (data) rememberSession({ id, key, title: data.title })
  }, [data, names, id, key])

  if (data === undefined) return <div className="page"><span className="spinner" /></div>
  if (data === null) return <div className="page"><p>Lien invalide.</p></div>

  const update = async (body: Record<string, unknown>, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return false
    setError('')
    try {
      await contestApi.update(id, key, body)
      refresh()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }
  /** un appui, puis la télécommande attend un peu (un double appui sauterait une étape) */
  const press = async (body: Record<string, unknown>, ms = 1500, confirmText?: string) => {
    if (locked) return
    if (confirmText && !confirm(confirmText)) return
    setLocked(true)
    setTimeout(() => setLocked(false), ms)
    await update(body)
  }
  const saveNames = async () => {
    await update({ studios: names })
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }
  const upload = async (files: FileList | null, kind: 'track' | 'logo') => {
    if (!files?.length) return
    setError('')
    try {
      for (const f of Array.from(files)) {
        setUploading(f.name)
        await contestApi.upload(id, key, f, kind)
        if (kind === 'logo') {
          const accent = await accentOf(f)
          if (accent) await contestApi.update(id, key, { accent })
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setUploading('')
    refresh()
  }
  const perTable = (t: number) => data.voters.filter((v) => v.table === t).length
  const k = `?k=${encodeURIComponent(key)}`
  const STEPS = showSteps(data.results)
  const current = currentStep(STEPS, data)
  const step = STEPS[current]
  const next = STEPS[current + 1]
  const goStep = (i: number) => {
    const st = STEPS[i]
    if (st) press(st.apply, 3000, st.confirm)
  }
  const replay = async () => {
    await update({ screen: { mode: 'count', step: 'clos' } })
    setTimeout(() => update(step.apply), 2500)
  }
  const showCount = step.id === 'vote' || step.id === 'clos'

  // ----- avant-premières
  const w = data.wheel
  const studioLabel = (t: number | null) => data.studios.find((s) => s.table === t)?.label ?? ''
  const remaining = data.studios.filter((s) => !data.presented.includes(s.table))
  const spinning = data.screen.mode === 'wheel' && !!w.target && serverNow() - w.at < SPIN_MS + 500
  const left = timerLeft(data.timer)
  const running = !!data.timer.endsAt && left > 0
  let scene: ReactNode = null
  if (step.id === 'scene') {
    const spinBtn = (label: string) => (
      <button className="btn btn-primary btn-lg contest-next-step" disabled={locked || !remaining.length} onClick={() => press({ spin: true }, 2500)}>
        🎡 {label}
      </button>
    )
    let ctl: ReactNode
    if (data.screen.mode === 'wheel' && !w.target) ctl = remaining.length ? spinBtn(data.presented.length ? 'Tourner la roue' : 'Tourner la roue : premier studio') : null
    else if (spinning) ctl = <div className="contest-big center">🎡 La roue tourne…</div>
    else if (data.screen.mode === 'wheel')
      ctl = (
        <>
          <div className="contest-on-stage">🎬 {studioLabel(w.target)}</div>
          <button
            className="btn btn-primary btn-lg contest-next-step"
            disabled={locked}
            onClick={() => press({ screen: { mode: 'stage', step: 'scene' }, timer: 'start' })}
          >
            ⏱ Lancer le chrono {fmt(data.timer.duration)}
          </button>
          <button className="btn btn-sm" onClick={() => press({ undoSpin: true }, 1500, `${studioLabel(w.target)} n’est pas prêt ? Il retourne dans la roue.`)}>
            Studio absent : il retourne dans la roue
          </button>
        </>
      )
    else
      ctl = (
        <>
          <div className="contest-on-stage">🎬 {studioLabel(w.target)}</div>
          <div className={`contest-chrono${left === 0 ? ' over' : left <= 30000 ? ' hurry' : ''}`}>{left === 0 ? '🔔 Temps écoulé' : fmt(left)}</div>
          <div className="row contest-chrono-btns">
            {running ? (
              <button className="btn" onClick={() => press({ timer: 'pause' }, 600)}>
                ⏸ Pause
              </button>
            ) : (
              left > 0 && (
                <button className="btn" onClick={() => press({ timer: 'resume' }, 600)}>
                  ▶️ Reprendre
                </button>
              )
            )}
            <button className="btn" onClick={() => press({ timer: 'add' }, 600)}>
              +30 s
            </button>
            <button className="btn" onClick={() => press({ timer: 'start' }, 600, 'Relancer le chrono depuis le début ?')}>
              ↺ Recommencer
            </button>
          </div>
          {remaining.length > 0 && spinBtn(`Studio suivant (${remaining.length} restant${remaining.length > 1 ? 's' : ''})`)}
        </>
      )
    scene = (
      <div className="stack contest-scene">
        {ctl}
        <div className="contest-chips">
          {data.studios.map((s) => (
            <span key={s.table} className={`contest-chip${data.presented.includes(s.table) ? ' done' : ''}`}>
              {s.label}
            </span>
          ))}
        </div>
      </div>
    )
  }

  // ----- musique de l'étape
  const m = data.music
  const playing = m.playing ? data.tracks.find((t) => t.id === m.track) : undefined
  const stepTrack = data.stepMusic[step.id] ?? ''
  const music = (
    <div className="contest-music">
      <div className="row">
        <span>🎵</span>
        <select className="input grow" value={stepTrack} onChange={(e) => update({ stepMusic: { [step.id]: e.target.value } })}>
          <option value="">{data.tracks.length ? '— Musique de cette étape —' : 'Aucune musique (voir « Musiques » plus bas)'}</option>
          {data.tracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="row">
        <button className="btn btn-primary grow" disabled={!stepTrack} onClick={() => update({ music: { play: stepTrack, loop } })}>
          ▶️ Lancer
        </button>
        <button className="btn grow" disabled={!m.playing} onClick={() => update({ music: { stop: true } })}>
          ⏹ Couper
        </button>
        <label className="row contest-loop">
          <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> en boucle
        </label>
      </div>
      {playing && (
        <div className="muted">
          🔊 En cours : <b>{playing.name}</b>
          {m.loop && ' (en boucle)'}
        </div>
      )}
    </div>
  )

  const known = knownSessions()

  return (
    <div className="page contest-pilot">
      <div className="page-header">
        <span className="brand">Live</span>
        <h1>{data.title}</h1>
      </div>
      {error && <p className="err">⚠️ {error}</p>}

      <div className="card stack contest-remote">
        <div className="muted">
          Étape {current + 1} sur {STEPS.length} · à l’écran : {step.screen}
        </div>
        <h2>{step.label}</h2>
        {music}
        {scene}
        {showCount && (
          <>
            <div className="contest-big">
              {data.voters.length}
              {data.expected > 0 && <span className="muted"> / {data.expected}</span>} <small className="muted">votants</small>
            </div>
            {expectedDraft === null ? (
              <div className="row">
                <span className="muted">Participants présents : {data.expected || 'non indiqué'}</span>
                <button className="btn btn-sm" onClick={() => setExpectedDraft(String(data.expected || ''))}>
                  Modifier
                </button>
              </div>
            ) : (
              <form
                className="row"
                onSubmit={async (e) => {
                  e.preventDefault()
                  await update({ expected: Number(expectedDraft) || 0 })
                  setExpectedDraft(null)
                }}
              >
                <span>Participants présents :</span>
                <input
                  className="input"
                  style={{ width: 100 }}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={expectedDraft}
                  onChange={(e) => setExpectedDraft(e.target.value)}
                  autoFocus
                />
                <button className="btn btn-primary btn-sm">OK</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExpectedDraft(null)}>
                  Annuler
                </button>
              </form>
            )}
          </>
        )}
        {next ? (
          <button
            className={`btn btn-lg contest-next-step${step.id === 'scene' && remaining.length ? '' : ' btn-primary'}`}
            disabled={locked}
            onClick={() =>
              step.id === 'scene' && remaining.length
                ? press(next.apply, 3000, `Il reste ${remaining.length} studio(s) à passer. Ouvrir le vote quand même ?`)
                : goStep(current + 1)
            }
          >
            Étape suivante : {next.label} →
          </button>
        ) : (
          <p className="center">🎬 Fin du déroulé. Bravo !</p>
        )}
        <div className="row">
          {current > 0 && (
            <button className="btn btn-sm" disabled={locked} onClick={() => goStep(current - 1)}>
              ← Retour
            </button>
          )}
          {data.screen.mode === 'reveal' && (
            <button className="btn btn-sm" onClick={replay}>
              ↻ Rejouer la révélation
            </button>
          )}
        </div>
        <ol className="contest-steplist">
          {STEPS.map((st, i) => (
            <li key={st.id} className={i === current ? 'now' : i < current ? 'done' : ''}>
              <button onClick={() => i !== current && goStep(i)}>
                {st.label}
                {data.stepMusic[st.id] && ' 🎵'}
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="card stack">
        <h3>Noms des studios</h3>
        <p className="muted">Tapez le nom choisi par chaque table. Il apparaît sur la roue et sur les téléphones (sinon « Studio 3 »).</p>
        <div className="contest-names">
          {data.studios.map((s) => (
            <label key={s.table} className="row">
              <span className="contest-num">{s.table}</span>
              <input
                className="input grow"
                placeholder={`Studio ${s.table}`}
                value={names?.[s.table] ?? ''}
                onChange={(e) => setNames({ ...(names ?? {}), [s.table]: e.target.value })}
              />
              <span className="muted contest-count" title="votants de cette table">{perTable(s.table)} 🗳️</span>
            </label>
          ))}
        </div>
        <div className="row">
          <button className="btn btn-primary" onClick={saveNames}>
            Enregistrer les noms
          </button>
          {saved && <span className="muted">✓ Enregistré</span>}
        </div>
      </div>

      <details className="card">
        <summary>
          <b>Musiques ({data.tracks.length})</b>
        </summary>
        <div className="stack" style={{ marginTop: 12 }}>
          <p className="muted">Envoyez vos fichiers MP3. Choisissez ensuite la musique de chaque étape, en haut, et lancez-la quand vous voulez.</p>
          <div className="stack contest-brand">
            <b>🎬 Musiques d’entrée des studios</b>
            <span className="muted">
              Se lancent toutes seules quand la roue s’arrête et s’effacent au lancement du chrono. Cochez-en plusieurs : elles alternent d’un studio à
              l’autre.
            </span>
            {data.tracks.length === 0 && <span className="muted">Ajoutez d’abord des musiques.</span>}
            {data.tracks.map((t) => {
              const on = data.entranceTracks.includes(t.id)
              return (
                <label key={t.id} className="row">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      update({ entranceTracks: on ? data.entranceTracks.filter((x) => x !== t.id) : [...data.entranceTracks, t.id] })
                    }
                  />
                  <span className="grow">{t.name}</span>
                  {on && <span className="muted">n° {data.entranceTracks.indexOf(t.id) + 1}</span>}
                </label>
              )
            })}
          </div>
          <input ref={fileInput} type="file" accept="audio/*,.mp3,.m4a,.wav" multiple hidden onChange={(e) => upload(e.target.files, 'track').then(() => (e.target.value = ''))} />
          <button className="btn btn-primary" disabled={!!uploading} onClick={() => fileInput.current?.click()}>
            {uploading ? `Envoi de ${uploading}…` : '⬆️ Ajouter des musiques (MP3)'}
          </button>
          {data.tracks.map((t) => (
            <div key={t.id} className="row">
              <span className="grow">
                {t.name}
                <span className="muted"> · {(t.size / 1e6).toFixed(1)} Mo</span>
              </span>
              <button className="btn btn-sm" onClick={() => update({ music: { play: t.id, loop: false } })}>
                ▶️
              </button>
              <button className="btn btn-sm btn-danger" onClick={() => update({ removeTrack: t.id }, `Supprimer « ${t.name} » ?`)}>
                ✕
              </button>
            </div>
          ))}
        </div>
      </details>

      <details className="card">
        <summary>
          <b>Résultats (pour vous seul)</b>
        </summary>
        <div className="contest-results">
          {data.results.map((r) => (
            <div key={r.id}>
              <h4>{r.label}</h4>
              <ol>
                {r.ranking.map((x) => (
                  <li key={x.table}>
                    {x.name} : <b>{x.votes}</b>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </details>

      <details className="card">
        <summary>
          <b>Votants ({data.voters.length})</b>
        </summary>
        <table className="history-table">
          <tbody>
            {data.voters.map((v) => (
              <tr key={v.uid}>
                <td>Table {v.table}</td>
                <td>{v.name}</td>
                <td>
                  <button className="btn btn-sm btn-danger" onClick={() => update({ removeVoter: v.uid }, `Supprimer le vote de ${v.name} ?`)}>
                    Supprimer
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      <details className="card">
        <summary>
          <b>Réglages</b>
        </summary>
        <div className="stack" style={{ marginTop: 12 }}>
          <a className="btn" href={`/v/${id}/ecran`} target="_blank" rel="noreferrer">
            Ouvrir l’écran à projeter ↗
          </a>
          <p className="muted">🔊 Pour le son sans rien toucher, ouvrez plutôt l’écran avec le raccourci « Écran Nejmatou Lakoum » du bureau.</p>
          <Link className="btn" to={`/v/${id}/qr${k}`} target="_blank">
            QR codes des tables (PDF, 4 par feuille) ↗
          </Link>

          <div className="row">
            <span>⏱ Chrono des avant-premières :</span>
            <select className="input" value={data.timer.duration} onChange={(e) => update({ timerDuration: Number(e.target.value) })}>
              {[60, 90, 120, 150, 180, 240, 300, 420, 600].map((s) => (
                <option key={s} value={s * 1000}>
                  {fmt(s * 1000)}
                </option>
              ))}
            </select>
          </div>

          <label className="row contest-brand">
            <input type="checkbox" checked={!!data.arabic} onChange={(e) => update({ arabic: e.target.checked })} />
            <b>Afficher la traduction en arabe sur l’écran</b>
          </label>

          <HookField value={data.hook ?? ''} onSave={(hook) => update({ hook })} />
          {data.arabic && (
            <HookField
              value={data.hookAr ?? ''}
              onSave={(hookAr) => update({ hookAr })}
              label="Accroche en arabe"
              placeholder="لو كانت كامبيزو 2026 فيلمًا…"
              rtl
            />
          )}

          <div className="stack contest-brand">
            <b>Logo du client</b>
            {data.logo ? (
              <div className="row">
                <div className="nj-logo nj-logo-inline">
                  <img src={data.logo} alt="" />
                </div>
                <button className="btn btn-sm btn-danger" onClick={() => update({ removeLogo: true })}>
                  Retirer
                </button>
              </div>
            ) : (
              <p className="muted">Il s’affiche en bas à droite de l’écran projeté.</p>
            )}
            <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => upload(e.target.files, 'logo').then(() => (e.target.value = ''))} />
            <button className="btn" onClick={() => logoInput.current?.click()}>
              {data.logo ? 'Changer le logo' : '⬆️ Ajouter le logo'}
            </button>
            <label className="row">
              <span>Couleur d’accent (roue, chrono) :</span>
              <input type="color" value={data.accent ?? '#c99a2e'} onChange={(e) => update({ accent: e.target.value })} />
            </label>
          </div>

          <div className="stack">
            <b>Adresse du vote</b>
            {data.domains.length ? (
              <p className="muted">
                ✓ <b>{data.domains.join(', ')}</b> ouvre cette session.
              </p>
            ) : (
              <button className="btn" onClick={() => update({ domains: ['nejmatoulakoum.ma'], ownerKeys: known.map((x) => x.key) })}>
                Utiliser nejmatoulakoum.ma pour cette session
              </button>
            )}
          </div>

          <Link className="btn" to="/v/nouveau">
            ➕ Nouvelle session
          </Link>
          <button className="btn btn-danger" onClick={() => update({ resetShow: true, screen: { mode: 'wheel', step: 'scene' } }, 'Remettre la roue à zéro (tous les studios y retournent) ?')}>
            Remettre la roue à zéro
          </button>
          <button
            className="btn btn-danger"
            onClick={() =>
              update({ resetVotes: true, phase: 'wait', screen: { mode: 'slide', step: 'affiche' } }, 'Effacer TOUS les votes et revenir au début ? (à faire après les essais)')
            }
          >
            Effacer tous les votes (après les essais)
          </button>
        </div>
      </details>
    </div>
  )
}

/** l'accroche de la slide des consignes, propre à chaque session */
function HookField({
  value,
  onSave,
  label = 'Accroche de la slide des consignes',
  placeholder = 'Ex. : Si Campezo 2026 était un film…',
  rtl = false,
}: {
  value: string
  onSave: (v: string) => Promise<unknown>
  label?: string
  placeholder?: string
  rtl?: boolean
}) {
  const [draft, setDraft] = useState(value)
  const [ok, setOk] = useState(false)
  useEffect(() => setDraft(value), [value])
  return (
    <form
      className="stack contest-brand"
      onSubmit={async (e) => {
        e.preventDefault()
        await onSave(draft.trim())
        setOk(true)
        setTimeout(() => setOk(false), 2000)
      }}
    >
      <b>{label}</b>
      <input className="input" dir={rtl ? 'rtl' : undefined} value={draft} maxLength={120} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} />
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={draft.trim() === value}>
          Enregistrer
        </button>
        {ok && <span className="muted">✓ Enregistré</span>}
      </div>
    </form>
  )
}

/** la couleur la plus présente (et vive) d'un logo, pour l'accent de l'écran */
async function accentOf(file: File): Promise<string | null> {
  try {
    const img = new Image()
    img.src = URL.createObjectURL(file)
    await img.decode()
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0, 64, 64)
    const px = g.getImageData(0, 0, 64, 64).data
    const buckets = new Map<string, { n: number; r: number; g: number; b: number }>()
    for (let i = 0; i < px.length; i += 4) {
      const [r, gr, b, a] = [px[i], px[i + 1], px[i + 2], px[i + 3]]
      const max = Math.max(r, gr, b)
      const min = Math.min(r, gr, b)
      if (a < 200 || max - min < 60) continue // transparent ou gris
      const k = `${r >> 5}-${gr >> 5}-${b >> 5}`
      const x = buckets.get(k) ?? { n: 0, r: 0, g: 0, b: 0 }
      buckets.set(k, { n: x.n + 1, r: x.r + r, g: x.g + gr, b: x.b + b })
    }
    const best = [...buckets.values()].sort((a, b) => b.n - a.n)[0]
    if (!best) return null
    const hex = (v: number) => Math.round(v / best.n).toString(16).padStart(2, '0')
    return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- nouvelle session

export function ContestNew() {
  useContestTheme()
  const [title, setTitle] = useState('Nejmatou Lakoum')
  const [tables, setTables] = useState('10')
  const [expected, setExpected] = useState('')
  const [useDomain, setUseDomain] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [made, setMade] = useState<{ id: string; key: string } | null>(null)
  const known = knownSessions()

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await contestApi.create({ title: title.trim() || 'Nejmatou Lakoum', tables: Number(tables) || 10, expected: Number(expected) || 0 })
      rememberSession({ id: r.id, key: r.key, title })
      if (useDomain) {
        try {
          await contestApi.update(r.id, r.key, { domains: ['nejmatoulakoum.ma'], ownerKeys: known.map((x) => x.key) })
        } catch (err) {
          setError(`Session créée, mais l’adresse n’a pas pu être prise : ${err instanceof Error ? err.message : err}`)
        }
      }
      setMade(r)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    setBusy(false)
  }

  const remote = made ? `${location.origin}/v/${made.id}/pilote?k=${encodeURIComponent(made.key)}` : ''
  return (
    <div className="page contest-pilot">
      <div className="page-header">
        <span className="brand">Live</span>
        <h1>Nouvelle session</h1>
      </div>
      {error && <p className="err">⚠️ {error}</p>}
      {made ? (
        <div className="card stack center">
          <h2>✓ Session créée</h2>
          <p>Scannez ce QR code avec votre téléphone : c’est votre télécommande.</p>
          <div className="qr-white">
            <QRCodeSVG value={remote} size={220} level="M" />
          </div>
          <a className="btn btn-primary btn-lg" href={remote}>
            Ouvrir la télécommande →
          </a>
          <p className="muted">Gardez ce lien pour vous : il donne accès aux résultats.</p>
        </div>
      ) : (
        <form className="card stack" onSubmit={create}>
          <label className="stack">
            <b>Nom de l’événement</b>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
          </label>
          <label className="stack">
            <b>Nombre de studios (de tables)</b>
            <input className="input" type="number" inputMode="numeric" min={2} max={30} value={tables} onChange={(e) => setTables(e.target.value)} />
          </label>
          <label className="stack">
            <b>Nombre de participants</b>
            <span className="muted">Pour le compteur de votes. Modifiable le jour J.</span>
            <input className="input" type="number" inputMode="numeric" min={0} value={expected} onChange={(e) => setExpected(e.target.value)} placeholder="Ex. : 73" />
          </label>
          <label className="row">
            <input type="checkbox" checked={useDomain} onChange={(e) => setUseDomain(e.target.checked)} /> nejmatoulakoum.ma ouvre cette session (la précédente n’y sera plus)
          </label>
          <button className="btn btn-primary btn-lg" disabled={busy}>
            {busy ? '…' : 'Créer la session'}
          </button>
        </form>
      )}
      {known.length > 0 && (
        <div className="card stack">
          <h3>Sessions ouvertes sur cet appareil</h3>
          {known.map((s) => (
            <a key={s.id} className="btn" href={`/v/${s.id}/pilote?k=${encodeURIComponent(s.key)}`}>
              {s.title} · {new Date(s.at).toLocaleDateString('fr-FR')}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- écran projeté

/** les gagnants d'une catégorie (plusieurs en cas d'égalité) */
const winnersOf = (ranking: Ranked[]) => ranking.filter((r) => r.votes > 0 && r.votes === ranking[0].votes)

/** places 1 à 3 (classement « olympique » : en cas d'égalité, même place, et la suivante est sautée) */
function placesOf(ranking: Ranked[]) {
  const voted = ranking.filter((r) => r.votes > 0)
  const places: { rank: number; studios: Ranked[] }[] = []
  for (const r of voted) {
    const rank = 1 + voted.filter((x) => x.votes > r.votes).length
    if (rank > 3) break
    const p = places.find((x) => x.rank === rank)
    if (p) p.studios.push(r)
    else places.push({ rank, studios: [r] })
  }
  return places
}
const MEDAL: Record<number, string> = { 1: '🏆', 2: '🥈', 3: '🥉' }
const PLACE: Record<number, string> = { 1: '1er', 2: '2e', 3: '3e' }
/** un seul roulement de tambour, puis les 3 premiers apparaissent ensemble */
const ROLL = 8000

function Reveal({ data }: { data: ContestScreenData }) {
  const res = data.results[data.screen.cat]
  const places = res ? placesOf(res.ranking) : []
  const order = [...places].reverse() // du 3e au 1er (ex æquo : une seule place pour plusieurs studios)
  const n = order.length
  const [shown, setShown] = useState(false)
  useEffect(() => {
    setShown(false)
    if (!n) return
    let stop = () => {}
    const start = setTimeout(() => (stop = drumRoll(ROLL)), 600)
    const end = setTimeout(() => {
      setShown(true)
      cymbal(true)
    }, 600 + ROLL)
    return () => {
      clearTimeout(start)
      clearTimeout(end)
      stop()
    }
  }, [data.screen.cat, data.screen.mode, n])
  if (!res) return null
  const votes = (x: number) => `${x} vote${x > 1 ? 's' : ''}`
  return (
    <div className="contest-reveal">
      <div className="contest-cat">{res.label}</div>
      {n === 0 && <div className="contest-status">Aucun vote</div>}
      <div className="contest-places">
        {order.map((p) => (
          <div key={p.rank} className={`contest-place rank-${p.rank}${shown ? ' in' : ''}`}>
            <div className="contest-medal">{MEDAL[p.rank]}</div>
            <div className="contest-place-label">
              {PLACE[p.rank]}
              {p.studios.length > 1 && ' ex æquo'}
            </div>
            <div className="contest-place-name">{p.studios.map((x) => x.name).join(' & ')}</div>
            <div className="contest-winner-votes">{votes(p.studios[0].votes)}</div>
          </div>
        ))}
      </div>
      {n > 0 && !shown && (
        <div className="contest-drum">
          🥁 <span>{places[0].studios.length > 1 ? 'Et les gagnants sont…' : 'Et le gagnant est…'}</span>
        </div>
      )}
    </div>
  )
}

/**
 * Le navigateur n'autorise le son qu'après un clic, sauf si l'écran est ouvert par un raccourci du bureau
 * (navigateur lancé avec le son automatique). Rien à l'écran : un clic n'importe où suffit sinon.
 */
function useSound() {
  useEffect(() => autoUnlock(() => {}), [])
}

export function ContestScreen() {
  useContestTheme()
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  // ?revele=0 : cette page révèle directement la catégorie 0 (anciens raccourcis « Résultat » du bureau)
  const forced = params.get('revele')
  const [polled] = usePoll<ContestScreenData>(
    () => (key && forced !== null ? contestApi.admin(id, key) : contestApi.screen(id)).then((d) => (syncClock(d.now), d)),
    1000,
    [id, key],
  )
  useSound()
  useShowMusic(polled)
  if (polled === undefined) return <div className="page"><span className="spinner" /></div>
  if (polled === null) return <div className="page"><p>Lien invalide.</p></div>
  const data: ContestScreenData = forced !== null ? { ...polled, screen: { mode: 'reveal', cat: Number(forced) || 0 } } : polled
  const mode = data.screen.mode

  if (mode === 'slide' || mode === 'wheel' || mode === 'stage')
    return (
      <Canvas accent={data.accent}>
        {mode === 'slide' && <Slide key={data.screen.step} id={data.screen.step ?? 'affiche'} d={data} />}
        {mode === 'wheel' && <Wheel d={data} />}
        {mode === 'stage' && <Stage d={data} />}
      </Canvas>
    )

  let body
  if (mode === 'reveal') body = <Reveal data={data} />
  else if (mode === 'podium')
    body = (
      <div className="contest-podium">
        {data.results.map((r) => {
          const w = winnersOf(r.ranking)
          return (
            <div key={r.id} className="contest-award">
              <div className="contest-cat small">{r.label}</div>
              <div className="contest-trophy">🏆</div>
              <div className="contest-winner-name">{w.length ? w.map((x) => x.name).join(' & ') : '—'}</div>
            </div>
          )
        })}
      </div>
    )
  else
    body = (
      <div className="contest-counter">
        <div className="contest-status">
          {data.phase === 'wait' ? 'Le vote va bientôt ouvrir' : data.phase === 'open' ? 'À vos votes !' : 'Les votes sont clos'}
        </div>
        <div className="contest-huge">
          {data.votersCount}
          {data.expected > 0 && <span> / {data.expected}</span>}
        </div>
        <div className="muted contest-sub">votants</div>
        <div className="contest-cats">{data.results.map((r) => r.label).join(' · ')}</div>
      </div>
    )

  return (
    <div className="stage contest-stage" style={data.accent ? ({ '--nj-accent': data.accent } as CSSProperties) : undefined}>
      <div className="contest-marquee">{data.title}</div>
      {data.logo && (
        <div className="nj-logo nj-logo-fixed">
          <img src={data.logo} alt="" />
        </div>
      )}
      <div className="stage-body">{body}</div>
    </div>
  )
}

// ---------------------------------------------------------------- QR codes à imprimer

export function ContestQr() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const key = params.get('k') ?? ''
  const [data] = usePoll(() => contestApi.admin(id, key), 60000, [id, key])
  const [origin, setOrigin] = useState<string | null>(null)
  useEffect(() => {
    fetch('/api/info')
      .then((r) => r.json())
      .then((i) => setOrigin((i.publicUrl ?? location.origin).replace(/\/$/, '')))
      .catch(() => setOrigin(location.origin))
  }, [])
  useEffect(() => {
    // nom proposé pour le fichier PDF
    if (data) document.title = `${data.title} - QR codes des tables`
  }, [data])
  if (data === undefined || !origin) return <div className="page"><span className="spinner" /></div>
  if (data === null) return <div className="page"><p>Lien invalide.</p></div>
  // 4 cartes par feuille A4
  const pages: (typeof data.studios)[] = []
  for (let i = 0; i < data.studios.length; i += 4) pages.push(data.studios.slice(i, i + 4))
  return (
    <div className="qr-sheet">
      <div className="qr-toolbar">
        <button className="btn btn-primary btn-lg" onClick={() => window.print()}>
          ⬇️ Télécharger en PDF
        </button>
        <span>
          Dans la fenêtre qui s’ouvre, choisissez <b>« Enregistrer au format PDF »</b> comme imprimante, puis <b>Enregistrer</b>. 4 QR
          codes par feuille A4.
        </span>
      </div>
      {pages.map((page, p) => (
        <div key={p} className="qr-page">
          {page.map((s) => (
            <div key={s.table} className="qr-card">
              <div className="qr-title">{data.title}</div>
              <div className="qr-table">Table {s.table}</div>
              <QRCodeSVG value={`${origin}/v/${id}?t=${s.table}`} size={220} level="M" />
              <div className="qr-help">Scannez pour voter</div>
              <div className="qr-small">{data.results.map((r) => r.label).join(' · ')}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
