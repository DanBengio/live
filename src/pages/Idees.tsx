/**
 * La Machine à idées (MetaBlob)
 *   /idees               accueil animateur : nouvel atelier, ateliers de cet ordinateur
 *   /idees/:id?k=clé     pilotage (étape 1 Défi, étape 2 Diverger, post-it)
 *   /i/:code/ecran       projection
 *   /i/:code             téléphone des participants (anonyme)
 *   /i                   saisie du code
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { QRCodeSVG } from 'qrcode.react'
import { loadThemeFonts } from '../lib/themes'
import {
  fmt,
  ideesApi,
  knownAteliers,
  rememberAtelier,
  syncClock,
  timeLeft,
  usePoll,
  usePublicOrigin,
  useTick,
  type HostState,
  type Idea,
  type PublicState,
  type Ranked,
} from '../lib/idees'
import './idees.css'

function useIdeesTheme(extra?: string) {
  useEffect(() => {
    loadThemeFonts('metablob')
    document.body.classList.add('theme-metablob', 'ix-body')
    if (extra) document.body.classList.add(extra)
    return () => {
      document.body.classList.remove('theme-metablob', 'ix-body')
      if (extra) document.body.classList.remove(extra)
    }
  }, [extra])
}

const Brand = () => (
  <div className="ix-brand">
    <span className="ix-blob" /> La Machine à idées <small>by MetaBlob</small>
  </div>
)

const STEPS = ['Défi', 'Diverger', 'Enrichir', 'Converger']

function phaseLabel(s: PublicState) {
  if (s.phase === 'setup') return 'Avant le jeu'
  if (s.phase === 'round') return `Manche ${s.round} sur ${s.rounds.count}`
  if (s.phase === 'break') return `Pause après la manche ${s.round} sur ${s.rounds.count}`
  return 'Divergence terminée'
}

function Board({ board, max = 10 }: { board: Ranked[]; max?: number }) {
  if (!board.length) return <p className="muted">Personne encore.</p>
  return (
    <ol className="ix-board">
      {board.slice(0, max).map((b, i) => (
        <li key={b.pseudo}>
          <span className="ix-rank">{i + 1}</span>
          <span className="ix-who">
            {b.emoji} {b.pseudo}
          </span>
          <span className="ix-pts">{b.points} pts</span>
        </li>
      ))}
    </ol>
  )
}

function Inspired({ idea, all }: { idea: Idea; all: Idea[] }) {
  const src = idea.inspiredBy ? all.find((x) => x.id === idea.inspiredBy) : null
  if (!src) return null
  return (
    <div className="ix-inspired">
      ↪ inspirée de {src.emoji} {src.pseudo} : « {src.text.length > 60 ? src.text.slice(0, 60) + '…' : src.text} »
    </div>
  )
}

// ---------------------------------------------------------------- accueil animateur

export function IdeesHome() {
  useIdeesTheme()
  const nav = useNavigate()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const list = knownAteliers()
  return (
    <div className="ix-page">
      <Brand />
      <form
        className="card stack"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            const a = await ideesApi.create(title.trim())
            rememberAtelier({ id: a.id, key: a.key, code: a.code, title: title.trim() || 'Atelier' })
            nav(`/idees/${a.id}`)
          } catch (err) {
            setError((err as Error).message)
            setBusy(false)
          }
        }}
      >
        <h2>Nouvel atelier</h2>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex. : Bar à Textile · 2027" maxLength={80} autoFocus />
        <button className="btn btn-primary btn-lg" disabled={busy}>
          Créer l’atelier
        </button>
        {error && <p className="ix-error">{error}</p>}
      </form>
      {list.length > 0 && (
        <div className="card stack">
          <h2>Mes ateliers (sur cet ordinateur)</h2>
          {list.map((a) => (
            <Link key={a.id} className="ix-known" to={`/idees/${a.id}`}>
              <b>{a.title}</b>
              <span className="muted">
                code {a.code} · {new Date(a.at).toLocaleDateString('fr-FR')}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- pilotage

export function IdeesHost() {
  useIdeesTheme()
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const urlKey = params.get('k')
  const key = urlKey ?? knownAteliers().find((a) => a.id === id)?.key ?? ''
  const [data, refresh, offline] = usePoll(() => ideesApi.host(id, key), 2000, [id, key])
  const origin = usePublicOrigin()
  useTick(500)

  // la clé reçue par lien est rangée sur cet ordinateur, puis retirée de l'adresse
  useEffect(() => {
    if (urlKey && data) {
      rememberAtelier({ id, key: urlKey, code: data.code, title: data.title })
      setParams({}, { replace: true })
    }
  }, [urlKey, data, id, setParams])
  useEffect(() => {
    if (data) syncClock(data.now)
  }, [data])

  const [error, setError] = useState('')
  const act = async (body: Record<string, unknown>) => {
    setError('')
    try {
      await ideesApi.update(id, key, body)
      refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // fin du chrono : la manche se ferme d'elle-même (après le délai de grâce du serveur)
  const stopping = useRef(0)
  const left = data ? timeLeft(data.timer) : 0
  useEffect(() => {
    if (data?.phase === 'round' && data.timer.endsAt && left === 0 && stopping.current !== data.round) {
      stopping.current = data.round
      setTimeout(() => act({ action: 'stop' }), 6000)
    }
  })

  if (data === undefined) return <div className="ix-page center"><span className="spinner" /></div>
  if (data === null)
    return (
      <div className="ix-page">
        <Brand />
        <p>Atelier introuvable, ou lien animateur invalide sur cet ordinateur.</p>
        <Link to="/idees">Retour</Link>
      </div>
    )

  const phoneUrl = `${origin}/i/${data.code}`
  const step = data.phase === 'setup' ? 0 : 1
  return (
    <div className="ix-page ix-host">
      <header className="ix-host-head">
        <Brand />
        <div className="grow" />
        <a className="btn" href={`/i/${data.code}/ecran`} target="_blank" rel="noreferrer">
          📽️ Ouvrir la projection
        </a>
      </header>
      {offline && <div className="ix-offline">Connexion perdue, nouvel essai…</div>}

      <div className="ix-host-top card">
        <div className="ix-qr">
          <QRCodeSVG value={phoneUrl} size={110} bgColor="#F5F1EE" fgColor="#1C1E1B" level="M" />
        </div>
        <div className="stack grow">
          <TitleField value={data.title} onSave={(t) => act({ title: t })} />
          <div>
            Code <b className="ix-code">{data.code}</b> · {data.players} participant{data.players > 1 ? 's' : ''} ·{' '}
            {data.ideas.length} idée{data.ideas.length > 1 ? 's' : ''}
          </div>
          <div className="muted ix-small">
            Téléphones : <a href={phoneUrl} target="_blank" rel="noreferrer">{phoneUrl}</a>
          </div>
        </div>
      </div>

      <div className="ix-steps">
        {STEPS.map((s, i) => (
          <div key={s} className={`ix-step${i === step ? ' on' : ''}${i > 1 ? ' later' : ''}`}>
            <b>{i + 1}</b> {s}
            {i > 1 && <small> · bientôt</small>}
          </div>
        ))}
      </div>

      {error && <p className="ix-error">{error}</p>}

      <div className="ix-host-grid">
        <div className="stack">
          <DefiForm data={data} onSave={act} />
          <DivergePanel data={data} act={act} left={left} />
          <PostIt onAdd={(t) => act({ addIdeas: t })} />
        </div>
        <div className="stack">
          <div className="card stack">
            <h3>Classement</h3>
            <Board board={data.board} max={20} />
          </div>
          <IdeaAdmin data={data} act={act} />
          <div className="card stack">
            <h3>Essai terminé ?</h3>
            <p className="muted ix-small">Efface les idées, les participants et les manches. Le défi est gardé.</p>
            <button
              className="btn btn-danger"
              onClick={() => confirm('Tout effacer (idées, participants, manches) ?') && act({ action: 'reset' })}
            >
              Remettre à zéro
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function TitleField({ value, onSave }: { value: string; onSave: (t: string) => void }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <input
      className="input ix-title-input"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() && v !== value && onSave(v.trim())}
      maxLength={80}
    />
  )
}

function DefiForm({ data, onSave }: { data: HostState; onSave: (b: Record<string, unknown>) => Promise<void> }) {
  const [f, setF] = useState(() => ({ ...data.defi, count: data.rounds.count, minutes: data.rounds.minutes, families: data.families }))
  const [saved, setSaved] = useState(true)
  const [open, setOpen] = useState(data.phase === 'setup')
  const set = (patch: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...patch }))
    setSaved(false)
  }
  const save = async () => {
    await onSave({
      defi: { question: f.question, context: f.context, limits: f.limits },
      rounds: { count: f.count, minutes: f.minutes },
      families: f.families,
    })
    setSaved(true)
  }
  if (!open)
    return (
      <div className="card stack">
        <div className="row">
          <h3 className="grow">1 · Défi</h3>
          <button className="btn btn-sm" onClick={() => setOpen(true)}>
            Modifier
          </button>
        </div>
        <p className="ix-question">{data.defi.question || <span className="muted">(pas encore de question)</span>}</p>
        <p className="muted ix-small">
          {data.rounds.count} manches de {data.rounds.minutes} min
        </p>
      </div>
    )
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <h3>1 · Défi</h3>
      <label className="stack ix-label">
        La question
        <div className="ix-hmw">
          <span>Comment pourrions-nous…</span>
          <input className="input" value={f.question} onChange={(e) => set({ question: e.target.value })} placeholder="… faire de 2027 notre meilleure année ?" maxLength={300} />
        </div>
      </label>
      <label className="stack ix-label">
        Le contexte (un paragraphe)
        <textarea className="input" rows={4} value={f.context} onChange={(e) => set({ context: e.target.value })} maxLength={3000} />
      </label>
      <label className="stack ix-label">
        Les limites à respecter
        <textarea className="input" rows={2} value={f.limits} onChange={(e) => set({ limits: e.target.value })} placeholder="Ex. : réglementation, budget, délais…" maxLength={1500} />
      </label>
      <div className="row">
        <label className="ix-label">
          Manches{' '}
          <input className="input ix-num" type="number" min={1} max={8} value={f.count} onChange={(e) => set({ count: Number(e.target.value) })} />
        </label>
        <label className="ix-label">
          Minutes par manche{' '}
          <input className="input ix-num" type="number" min={1} max={30} step={0.5} value={f.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} />
        </label>
      </div>
      <div className="stack ix-label">
        Familles de cartes
        <div className="row">
          {Object.entries(data.familyLabels).map(([k, label]) => (
            <label key={k} className="check">
              <input
                type="checkbox"
                checked={f.families.includes(k)}
                onChange={(e) => set({ families: e.target.checked ? [...f.families, k] : f.families.filter((x) => x !== k) })}
              />
              {label}
            </label>
          ))}
        </div>
      </div>
      <div className="row">
        <button className="btn btn-primary" disabled={saved}>
          {saved ? 'Enregistré' : 'Enregistrer'}
        </button>
        {data.phase !== 'setup' && saved && (
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
            Replier
          </button>
        )}
      </div>
    </form>
  )
}

function DivergePanel({ data, act, left }: { data: HostState; act: (b: Record<string, unknown>) => Promise<void>; left: number }) {
  const paused = data.phase === 'round' && !data.timer.endsAt
  const next = data.round + 1
  return (
    <div className="card stack">
      <h3>2 · Diverger</h3>
      <div className="ix-status">{phaseLabel(data)}</div>
      {data.phase === 'round' && (
        <div className="ix-timer-row">
          <span className={`ix-timer${left < 30000 ? ' low' : ''}`}>{left === 0 ? 'Temps écoulé' : fmt(left)}</span>
          {paused ? (
            <button className="btn" onClick={() => act({ action: 'resume' })}>▶️ Reprendre</button>
          ) : (
            <button className="btn" onClick={() => act({ action: 'pause' })}>⏸ Pause</button>
          )}
          <button className="btn" onClick={() => act({ action: 'addTime' })}>+1 min</button>
          <button className="btn btn-danger" onClick={() => act({ action: 'stop' })}>Terminer la manche</button>
        </div>
      )}
      {data.card && data.phase !== 'setup' && (
        <div className="ix-card-mini">
          <div className="ix-card-fam">Carte · {data.card.label}</div>
          <div>{data.card.text}</div>
          {data.card.hint && <div className="muted ix-small">{data.card.hint}</div>}
          <button className="btn btn-sm btn-ghost" onClick={() => act({ action: 'redraw' })}>
            🔄 Autre carte
          </button>
        </div>
      )}
      {(data.phase === 'setup' || data.phase === 'break') && next <= data.rounds.count && (
        <button className="btn btn-primary btn-lg" disabled={!data.defi.question.trim()} onClick={() => act({ action: 'start' })}>
          🚀 Lancer la manche {next}
        </button>
      )}
      {data.phase === 'setup' && !data.defi.question.trim() && <p className="muted ix-small">Écrivez d’abord la question du défi.</p>}
      {data.phase === 'break' && (
        <button className="btn btn-ghost" onClick={() => act({ action: 'finish' })}>
          Arrêter la divergence ici
        </button>
      )}
      {data.phase === 'done' && (
        <div className="row">
          <p className="grow">
            Bravo : {data.ideas.length} idées. Prochaine étape (Enrichir) : bientôt.
          </p>
          <button className="btn btn-sm" onClick={() => act({ action: 'reopen' })}>
            + une manche
          </button>
        </div>
      )}
    </div>
  )
}

function PostIt({ onAdd }: { onAdd: (text: string) => Promise<void> }) {
  const [t, setT] = useState('')
  return (
    <form
      className="card stack"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!t.trim()) return
        await onAdd(t)
        setT('')
      }}
    >
      <h3>📝 Ajouter des idées à la main</h3>
      <p className="muted ix-small">Plan B (réseau coupé, post-it) : une idée par ligne.</p>
      <textarea className="input" rows={3} value={t} onChange={(e) => setT(e.target.value)} />
      <button className="btn" disabled={!t.trim()}>
        Ajouter
      </button>
    </form>
  )
}

function IdeaAdmin({ data, act }: { data: HostState; act: (b: Record<string, unknown>) => Promise<void> }) {
  const ideas = [...data.allIdeas].reverse()
  return (
    <div className="card stack">
      <h3>Idées ({data.ideas.length})</h3>
      {!ideas.length && <p className="muted">Aucune idée pour l’instant.</p>}
      <div className="ix-admin-list">
        {ideas.map((i) => (
          <div key={i.id} className={`ix-admin-idea${i.hidden ? ' hidden' : ''}`}>
            <div className="grow">
              <div>{i.text}</div>
              <div className="muted ix-small">
                {i.emoji} {i.pseudo} · manche {i.round || '–'}
              </div>
              <Inspired idea={i} all={data.allIdeas} />
            </div>
            <button className="btn btn-sm btn-ghost" title={i.hidden ? 'Remettre' : 'Retirer'} onClick={() => act(i.hidden ? { showIdea: i.id } : { hideIdea: i.id })}>
              {i.hidden ? '↩︎' : '✕'}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- projection

export function IdeesScreen() {
  useIdeesTheme('ix-screen-body')
  const { code = '' } = useParams()
  const [data, , offline] = usePoll(() => ideesApi.state(code), 2000, [code])
  const origin = usePublicOrigin()
  useTick(500)
  useEffect(() => {
    if (data) syncClock(data.now)
  }, [data])
  if (data === undefined) return <div className="ix-screen center"><span className="spinner" /></div>
  if (data === null) return <div className="ix-screen"><p>Code inconnu.</p></div>
  const phoneUrl = `${origin}/i/${data.code}`
  const host = origin.replace(/^https?:\/\//, '')
  const left = timeLeft(data.timer)
  const question = data.defi.question ? `Comment pourrions-nous ${data.defi.question.replace(/^\s*(comment pourrions-nous|…|\.\.\.)\s*/i, '')}` : ''

  const qr = (size: number) => (
    <div className="ix-join">
      <QRCodeSVG value={phoneUrl} size={size} bgColor="#F5F1EE" fgColor="#1C1E1B" level="M" marginSize={2} />
      <div>
        <div className="ix-join-host">{/baratextile/.test(host) ? 'Scannez le QR code' : host + '/i'}</div>
        <div className="ix-join-code">{data.code}</div>
      </div>
    </div>
  )

  let body: ReactNode
  if (data.phase === 'setup') {
    body = (
      <div className="ix-lobby">
        <div className="ix-lobby-left">
          <div className="ix-kicker">Le défi</div>
          <h1 className="ix-big-q">{question || 'Le défi arrive…'}</h1>
          {data.defi.context && <p className="ix-context">{data.defi.context}</p>}
          <div className="ix-joined">
            <b>{data.players}</b> participant{data.players > 1 ? 's' : ''}
            <div className="ix-animals">{data.board.map((b) => <span key={b.pseudo} title={b.pseudo}>{b.emoji}</span>)}</div>
          </div>
        </div>
        <div className="ix-lobby-qr">
          <QRCodeSVG value={phoneUrl} size={360} bgColor="#F5F1EE" fgColor="#1C1E1B" level="M" marginSize={2} />
          <div className="ix-join-host">{/baratextile/.test(host) ? 'Scannez avec votre téléphone' : host + '/i'}</div>
          <div className="ix-join-code big">{data.code}</div>
        </div>
      </div>
    )
  } else {
    const wall = [...data.ideas].reverse().slice(0, 12)
    body = (
      <div className="ix-game">
        <div className="ix-game-main">
          <div className="ix-game-head">
            <div className="grow">
              <div className="ix-kicker">{phaseLabel(data)}</div>
              <h2 className="ix-q">{question}</h2>
            </div>
            {data.phase === 'round' && <div className={`ix-big-timer${left < 30000 ? ' low' : ''}`}>{left === 0 ? 'Stop !' : fmt(left)}</div>}
          </div>
          {data.card && data.phase === 'round' && (
            <div className="ix-card">
              <div className="ix-card-fam">🃏 Carte de contrainte · {data.card.label}</div>
              <div className="ix-card-text">{data.card.text}</div>
              {data.card.hint && <div className="ix-card-hint">{data.card.hint}</div>}
            </div>
          )}
          {data.phase === 'done' && <div className="ix-card"><div className="ix-card-text">Bravo ! {data.ideas.length} idées sur la table.</div></div>}
          {data.phase === 'break' && <div className="ix-card"><div className="ix-card-text">Pause. {data.ideas.length} idées pour l’instant.</div></div>}
          <div className="ix-wall">
            {wall.map((i) => (
              <div key={i.id} className={`ix-note${i.inspiredBy ? ' rebond' : ''}`}>
                <div className="ix-note-text">{i.text}</div>
                <div className="ix-note-by">
                  {i.emoji} {i.pseudo}
                  {i.inspiredBy && ' · ↪ rebond'}
                </div>
              </div>
            ))}
          </div>
        </div>
        <aside className="ix-side">
          <div className="ix-side-title">Classement</div>
          <Board board={data.board} max={8} />
          <div className="grow" />
          {qr(120)}
        </aside>
      </div>
    )
  }
  return (
    <div className="ix-screen">
      {offline && <div className="ix-offline">Connexion perdue…</div>}
      {body}
      <div className="ix-screen-foot">
        <Brand />
        <span>{data.ideas.length} idée{data.ideas.length > 1 ? 's' : ''} · {data.players} participant{data.players > 1 ? 's' : ''}</span>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- téléphone

export function IdeesJoin() {
  useIdeesTheme()
  const nav = useNavigate()
  const [code, setCode] = useState('')
  return (
    <div className="phone">
      <Brand />
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault()
          nav(`/i/${code}`)
        }}
      >
        <h2>Code de l’atelier</h2>
        <input
          className="input ix-code-input"
          inputMode="numeric"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="123456"
          autoFocus
        />
        <button className="btn btn-primary btn-lg" disabled={code.length !== 6}>
          Entrer
        </button>
      </form>
      <Link className="muted ix-small center" to="/idees">
        Espace animateur
      </Link>
    </div>
  )
}

export function IdeesPhone() {
  useIdeesTheme()
  const { code = '' } = useParams()
  const [joined, setJoined] = useState<PublicState | null | undefined>(undefined)
  const [data, refresh, offline] = usePoll(() => ideesApi.state(code), 2500, [code])
  const [text, setText] = useState('')
  const [rebond, setRebond] = useState<Idea | null>(null)
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState('')
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  useTick(500)

  // chaque téléphone reçoit son animal en arrivant
  useEffect(() => {
    ideesApi.join(code).then(setJoined, (e) => setJoined((e as { status?: number }).status === 404 ? null : undefined))
  }, [code])
  const s = data && data.me ? data : joined && data ? { ...data, me: data.me ?? joined.me } : data
  useEffect(() => {
    if (s) syncClock(s.now)
  }, [s])

  const others = useMemo(() => (s ? [...s.ideas].reverse().filter((i) => !s.me?.mine.includes(i.id)).slice(0, 40) : []), [s])

  if (s === undefined) return <div className="phone center"><span className="spinner" /></div>
  if (s === null || joined === null)
    return (
      <div className="phone">
        <Brand />
        <p>Ce code ne correspond à aucun atelier.</p>
        <Link to="/i">Saisir un autre code</Link>
      </div>
    )

  const left = timeLeft(s.timer)
  const me = s.me
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (t.length < 2 || busy) return
    setBusy(true)
    setError('')
    try {
      await ideesApi.send(code, t, rebond?.id ?? null)
      setText('')
      setRebond(null)
      setFlash(rebond ? '+1 · et +2 pour l’idée de départ !' : '+1 point')
      setTimeout(() => setFlash(''), 1800)
      refresh()
      inputRef.current?.focus()
    } catch (err) {
      setError((err as Error).message)
    }
    setBusy(false)
  }

  return (
    <div className="phone ix-phone">
      {offline && <div className="ix-offline">Connexion perdue, nouvel essai…</div>}
      <div className="ix-me">
        <span className="ix-me-emoji">{me?.emoji ?? '…'}</span>
        <div className="grow">
          <div className="ix-small muted">Tu es</div>
          <b>{me?.pseudo ?? '…'}</b>
        </div>
        {me && (
          <div className="ix-me-pts">
            <b>{me.points}</b> pts
            <div className="ix-small muted">{me.rank}ᵉ / {s.board.length}</div>
          </div>
        )}
      </div>

      {s.defi.question && <div className="ix-phone-q">Comment pourrions-nous {s.defi.question.replace(/^\s*(comment pourrions-nous|…|\.\.\.)\s*/i, '')}</div>}

      {s.phase === 'setup' && (
        <div className="feedback">
          <div className="big">💡</div>
          <h3>Bienvenue !</h3>
          <p className="muted">Le jeu commence bientôt. Garde cette page ouverte.</p>
          <p className="muted ix-small">+1 point par idée · +2 quand quelqu’un rebondit sur la tienne.</p>
        </div>
      )}

      {s.phase === 'round' && (
        <>
          <div className="ix-phone-bar">
            <span>Manche {s.round}/{s.rounds.count}</span>
            <span className={`ix-timer${left < 30000 ? ' low' : ''}`}>{left === 0 ? 'Stop !' : fmt(left)}</span>
          </div>
          {s.card && (
            <div className="ix-card phone-card">
              <div className="ix-card-fam">🃏 {s.card.label}</div>
              <div className="ix-card-text">{s.card.text}</div>
              {s.card.hint && <div className="ix-card-hint">{s.card.hint}</div>}
            </div>
          )}
          {s.open ? (
            <form className="card stack ix-send" onSubmit={send}>
              {rebond && (
                <div className="ix-rebond">
                  ↪ Tu rebondis sur {rebond.emoji} « {rebond.text} »
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRebond(null)}>
                    ✕
                  </button>
                </div>
              )}
              <textarea
                ref={inputRef}
                className="input"
                rows={2}
                maxLength={280}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Ton idée, en une phrase"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) send(e)
                }}
              />
              <button className="btn btn-primary btn-lg" disabled={busy || text.trim().length < 2}>
                Envoyer
              </button>
              {flash && <div className="ix-flash">{flash}</div>}
              {error && <p className="ix-error">{error}</p>}
            </form>
          ) : (
            <div className="feedback">
              <div className="big">⏱️</div>
              <h3>Temps écoulé</h3>
            </div>
          )}
        </>
      )}

      {s.phase === 'break' && (
        <div className="feedback">
          <div className="big">☕</div>
          <h3>Fin de la manche {s.round}</h3>
          <p className="muted">La suivante arrive. Regarde l’écran !</p>
        </div>
      )}
      {s.phase === 'done' && (
        <div className="feedback ok">
          <div className="big">🎉</div>
          <h3>Bravo !</h3>
          <p className="muted">{s.ideas.length} idées au total. La suite se passe à l’écran.</p>
        </div>
      )}

      {s.phase === 'round' && s.open && others.length > 0 && (
        <div className="stack">
          <div className="ix-small muted">Rebondir sur une idée (+2 pour son auteur)</div>
          {others.map((i) => (
            <button key={i.id} className={`ix-other${rebond?.id === i.id ? ' on' : ''}`} onClick={() => {
              setRebond(i)
              inputRef.current?.focus()
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}>
              <span>{i.text}</span>
              <small>{i.emoji} {i.pseudo}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
