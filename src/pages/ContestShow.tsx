/**
 * Le spectacle projeté : diapos d'ouverture, roue des avant-premières, chrono, musique.
 * Tout est piloté depuis la télécommande ; l'écran ne fait que suivre.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { mediaUrl, serverNow, timerLeft, type ContestScreenData } from '../lib/contest'
import { cymbal, gong, tick } from '../lib/drums'

// ---------------------------------------------------------------- le déroulé (télécommande)

export interface ShowStep {
  id: string
  label: string
  /** ce qu'on voit à l'écran */
  screen: string
  apply: Record<string, unknown>
  confirm?: string
}
export const SLIDES: { id: string; label: string; screen: string }[] = [
  { id: 'affiche', label: 'Ouverture', screen: 'l’affiche Nejmatou Lakoum' },
  { id: 'concept', label: 'Le concept', screen: 'ce soir, vous faites du cinéma' },
  { id: 'prix', label: 'Les 3 trophées', screen: 'scénario, ambiance, affiche' },
  { id: 'mission', label: 'Les consignes', screen: 'votre studio, votre film' },
  { id: 'atelier', label: 'Atelier', screen: '« Silence… on tourne ! »' },
  { id: 'ceremonie', label: 'Cérémonie des Nejma', screen: 'annonce de la 2e partie' },
]
export function showSteps(cats: { label: string }[]): ShowStep[] {
  return [
    ...SLIDES.map((s) => ({ ...s, apply: { screen: { mode: 'slide', step: s.id } } })),
    { id: 'scene', label: 'Les avant-premières', screen: 'la roue, puis le chrono', apply: { screen: { mode: 'wheel', step: 'scene' } } },
    { id: 'vote', label: 'Ouvrir le vote', screen: 'le compteur des votants', apply: { phase: 'open', screen: { mode: 'count', step: 'vote' } } },
    {
      id: 'clos',
      label: 'Clôturer le vote',
      screen: '« Les votes sont clos »',
      apply: { phase: 'closed', screen: { mode: 'count', step: 'clos' } },
      confirm: 'Clôturer le vote ? Plus personne ne pourra voter.',
    },
    ...cats.map((c, i) => ({
      id: `reveal${i}`,
      label: `Révéler : ${c.label}`,
      screen: 'tambour, puis le top 3',
      apply: { phase: 'closed', screen: { mode: 'reveal', cat: i, step: `reveal${i}` } },
    })),
    { id: 'podium', label: 'Palmarès', screen: 'les 3 gagnants', apply: { phase: 'closed', screen: { mode: 'podium', step: 'podium' } } },
  ]
}
/** l'étape en cours, d'après ce qu'affiche l'écran */
export function currentStep(steps: ShowStep[], d: ContestScreenData) {
  const s = d.screen
  const byId = steps.findIndex((x) => x.id === s.step)
  if (byId >= 0) return byId
  const at = (id: string) => steps.findIndex((x) => x.id === id)
  if (s.mode === 'podium') return at('podium')
  if (s.mode === 'reveal') return at(`reveal${s.cat}`)
  if (s.mode === 'wheel' || s.mode === 'stage') return at('scene')
  if (s.mode === 'count') return d.phase === 'closed' ? at('clos') : at('vote')
  return 0
}

export const fmt = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
export const SPIN_MS = 7000
const minutes = (ms: number) => (ms % 60000 ? fmt(ms) : `${ms / 60000} minute${ms > 60000 ? 's' : ''}`)

/** se redessine toutes les `ms` millisecondes (chrono, roue) */
export function useTick(ms: number) {
  const [, set] = useState(0)
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms)
    return () => clearInterval(t)
  }, [ms])
}

// ---------------------------------------------------------------- musique (écran projeté)

export function useShowMusic(d: ContestScreenData | null | undefined) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const last = useRef<number | null>(null)
  const fade = useRef<ReturnType<typeof setInterval>>()
  const later = useRef<ReturnType<typeof setTimeout>>()
  // musiques d'entrée : on reprend là où elles s'étaient arrêtées au studio précédent
  const resumeAt = useRef<Record<string, number>>({})
  const playingEntrance = useRef<string | null>(null)
  useEffect(() => {
    const a = new Audio()
    a.preload = 'auto'
    audio.current = a
    // son bloqué par le navigateur : on relance au premier clic
    const retry = () => {
      if (a.dataset.want === '1' && a.paused) a.play().catch(() => {})
    }
    window.addEventListener('pointerdown', retry, true)
    window.addEventListener('keydown', retry, true)
    return () => {
      a.pause()
      window.removeEventListener('pointerdown', retry, true)
      window.removeEventListener('keydown', retry, true)
    }
  }, [])
  const nonce = d?.music.nonce
  useEffect(() => {
    const a = audio.current
    if (!d || !a || nonce === undefined || last.current === nonce) return
    const first = last.current === null
    last.current = nonce
    clearInterval(fade.current)
    clearTimeout(later.current)
    if (playingEntrance.current) resumeAt.current[playingEntrance.current] = a.currentTime
    playingEntrance.current = null
    const m = d.music
    const tr = d.tracks.find((t) => t.id === m.track)
    if (m.playing && tr) {
      const url = mediaUrl(d.id, tr.file)
      if (!a.src.endsWith(url)) a.src = url
      a.loop = m.loop
      a.volume = 1
      const pos = m.entrance ? (resumeAt.current[tr.id] ?? 0) : 0
      if (m.entrance) playingEntrance.current = tr.id
      const seek = () => {
        try {
          a.currentTime = pos
        } catch {
          /* pas encore prêt */
        }
      }
      if (a.readyState >= 1) seek()
      else a.addEventListener('loadedmetadata', seek, { once: true })
      const go = () => {
        a.dataset.want = '1'
        a.play().catch(() => {})
      }
      // musique d'entrée : attend que la roue s'arrête
      const wait = m.startAt ? m.startAt - serverNow() : 0
      if (wait > 0) {
        a.dataset.want = '0'
        a.pause()
        later.current = setTimeout(go, wait)
      } else go()
    } else if (!first) {
      // arrêt en douceur (2 s)
      a.dataset.want = '0'
      fade.current = setInterval(() => {
        if (a.volume > 0.06) a.volume = Math.max(0, a.volume - 0.05)
        else {
          clearInterval(fade.current)
          a.pause()
          a.volume = 1
        }
      }, 100)
    }
  }, [nonce, d])
}

// ---------------------------------------------------------------- toile 1920 × 1080 mise à l'échelle

export function Canvas({ children, accent }: { children: ReactNode; accent?: string | null }) {
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / 1920, window.innerHeight / 1080))
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  const style = { transform: `translate(-50%, -50%) scale(${scale})`, ...(accent ? { '--nj-accent': accent } : {}) } as CSSProperties
  return (
    <div className="nj-viewport">
      <div className="nj-canvas" style={style}>
        {children}
      </div>
    </div>
  )
}

function Logo({ src }: { src: string | null }) {
  return src ? (
    <div className="nj-logo">
      <img src={src} alt="" />
    </div>
  ) : null
}

const Trophy = ({ size = 360 }: { size?: number }) => (
  <svg className="nj-trophy" width={size} height={size * 1.3} viewBox="0 0 400 520" aria-hidden>
    <defs>
      <linearGradient id="njgold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fff1b8" />
        <stop offset="0.45" stopColor="#e8c46a" />
        <stop offset="1" stopColor="#9c6f17" />
      </linearGradient>
      <linearGradient id="njbase" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#e8c46a" />
        <stop offset="1" stopColor="#7a5410" />
      </linearGradient>
      <radialGradient id="njhalo" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stopColor="#ffe9a6" stopOpacity="0.55" />
        <stop offset="1" stopColor="#ffe9a6" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="200" cy="170" r="165" fill="url(#njhalo)" />
    <polygon
      points="200,20 236.4,119.8 342.7,123.6 259,189.2 288.2,291.4 200,232 111.8,291.4 141,189.2 57.3,123.6 163.6,119.8"
      fill="url(#njgold)"
      stroke="#fff4cc"
      strokeWidth="4"
      strokeLinejoin="round"
    />
    <polygon points="200,62 221,122 284,125 234,164 252,226 200,190 148,226 166,164 116,125 179,122" fill="#fff6d6" fillOpacity="0.35" />
    <path d="M186 236 L214 236 L226 352 L174 352 Z" fill="url(#njbase)" />
    <ellipse cx="200" cy="360" rx="44" ry="14" fill="#e8c46a" />
    <path d="M150 378 L250 378 L276 448 L124 448 Z" fill="url(#njbase)" />
    <rect x="104" y="448" width="192" height="44" rx="8" fill="#5c3f0c" />
    <rect x="134" y="459" width="132" height="22" rx="4" fill="var(--nj-accent)" />
    <path d="M60 40 L66 58 L84 64 L66 70 L60 88 L54 70 L36 64 L54 58 Z" fill="#fff1b8" />
    <path d="M350 230 L354 242 L366 246 L354 250 L350 262 L346 250 L334 246 L346 242 Z" fill="#fff1b8" />
    <path d="M332 20 L335 29 L344 32 L335 35 L332 44 L329 35 L320 32 L329 29 Z" fill="#fff1b8" />
  </svg>
)

const Beams = () => (
  <svg className="nj-beams" width="1920" height="1080" viewBox="0 0 1920 1080" aria-hidden>
    <defs>
      <linearGradient id="njbeamL" x1="0" y1="0" x2="0.6" y2="1">
        <stop offset="0" stopColor="#f3d27a" stopOpacity="0.32" />
        <stop offset="1" stopColor="#f3d27a" stopOpacity="0" />
      </linearGradient>
      <linearGradient id="njbeamR" x1="1" y1="0" x2="0.4" y2="1">
        <stop offset="0" stopColor="#f3d27a" stopOpacity="0.32" />
        <stop offset="1" stopColor="#f3d27a" stopOpacity="0" />
      </linearGradient>
    </defs>
    <polygon points="140,0 260,0 1060,1080 640,1080" fill="url(#njbeamL)" />
    <polygon points="1660,0 1780,0 1280,1080 860,1080" fill="url(#njbeamR)" />
  </svg>
)

// ---------------------------------------------------------------- diapos

const MISSION = [
  ['Le nom du studio', 'Votre maison de production', 'اسم الاستوديو'],
  ['Le titre du film', 'Celui qu’on lira en haut de l’affiche', 'عنوان الفيلم'],
  ['Le genre', 'Comédie, thriller, aventure, drame, science-fiction…', 'نوع الفيلم'],
  ['Le synopsis', 'L’histoire en 3 ou 4 phrases', 'ملخّص القصة'],
  ['La tagline', 'La phrase choc qui donne envie de voir le film', 'العبارة الترويجية'],
  ['L’affiche', 'Une affiche qui représente votre groupe', 'الملصق'],
]
/** les prix en arabe (par identifiant de catégorie) */
const CAT_AR: Record<string, string> = { scenario: 'أفضل سيناريو', ambiance: 'أفضل أجواء', affiche: 'أفضل ملصق' }
const catAr = (c: { id: string; label: string }) => CAT_AR[c.id] ?? ''

/** une ligne en arabe sous le texte français, si la session l'a activée */
export function Ar({ d, children, className = '' }: { d: { arabic?: boolean }; children: ReactNode; className?: string }) {
  if (!d.arabic || !children) return null
  return (
    <span className={`nj-ar ${className}`} dir="rtl" lang="ar">
      {children}
    </span>
  )
}

export function Slide({ id, d }: { id: string; d: ContestScreenData }) {
  const cats = d.results
  const mins = Math.round(d.timer.duration / 60000)
  let body: ReactNode
  if (id === 'affiche')
    body = (
      <div className="nj-slide nj-affiche">
        <Beams />
        <div className="nj-center">
          <Trophy />
          <h1 className="nj-title">Nejmatou Lakoum</h1>
          <p className="nj-awards">{cats.map((c) => c.label).join(' · ')}</p>
          <Ar d={d} className="nj-ar-awards">{cats.map(catAr).join(' · ')}</Ar>
        </div>
      </div>
    )
  else if (id === 'concept')
    body = (
      <div className="nj-slide">
        <p className="nj-eyebrow">Nejmatou Lakoum · le concept</p>
        <h1 className="nj-h1">
          Aujourd’hui, vous faites du cinéma
          <Ar d={d} className="nj-ar-h1">اليوم، أنتم صُنّاع السينما</Ar>
        </h1>
        <div className="nj-steps">
          {[
            ['🎬', 'Chaque table devient un studio de cinéma', 'كل طاولة تصبح استوديو سينمائيًا'],
            ['🎞️', 'Vous imaginez votre film et créez son affiche', 'تتخيّلون فيلمكم وتصمّمون ملصقه'],
            ['🎤', `Chaque studio présente son film sur scène : ${minutes(d.timer.duration)}`, `كل استوديو يقدّم فيلمه على المنصّة: ${mins} ${mins > 2 && mins < 11 ? 'دقائق' : 'دقيقة'}`],
            ['🏆', 'Tout le monde vote, et on remet les trophées', 'الجميع يصوّت، ثم نسلّم الجوائز'],
          ].map(([e, t, ar], i) => (
            <div key={i} className="nj-step" style={{ '--i': i } as CSSProperties}>
              <span className="nj-step-num">{i + 1}</span>
              <span className="nj-step-emoji">{e}</span>
              <span className="nj-step-text">
                {t}
                <Ar d={d}>{ar}</Ar>
              </span>
            </div>
          ))}
        </div>
      </div>
    )
  else if (id === 'prix')
    body = (
      <div className="nj-slide">
        <p className="nj-eyebrow">Nejmatou Lakoum · les trophées</p>
        <h1 className="nj-h1">
          {cats.length} trophées à gagner
          <Ar d={d} className="nj-ar-h1">{cats.length} جوائز في انتظاركم</Ar>
        </h1>
        <div className="nj-prizes">
          {cats.map((c, i) => (
            <div key={c.id} className="nj-prize" style={{ '--i': i } as CSSProperties}>
              <Trophy size={150} />
              <div className="nj-prize-label">{c.label}</div>
              <Ar d={d} className="nj-ar-prize">{catAr(c)}</Ar>
            </div>
          ))}
        </div>
        <p className="nj-foot">
          🗳️ Chacun vote avec son téléphone… mais jamais pour son propre studio !
          <Ar d={d}>كلٌّ يصوّت بهاتفه… لكن ليس لاستوديو فريقه أبدًا!</Ar>
        </p>
      </div>
    )
  else if (id === 'mission')
    body = (
      <div className="nj-slide">
        <p className="nj-eyebrow">Nejmatou Lakoum · votre mission</p>
        <h1 className="nj-h1">
          Votre studio, votre film
          {d.arabic && <span className="nj-ar nj-ar-inline" dir="rtl" lang="ar">استوديوكم، فيلمكم</span>}
        </h1>
        {d.hook && (
          <p className="nj-hook">
            {d.hook}
            {d.hookAr && <span className="nj-ar nj-ar-inline" dir="rtl" lang="ar">{d.arabic ? d.hookAr : ''}</span>}
          </p>
        )}
        <p className="nj-lead">
          Imaginez ensemble le film que votre équipe pourrait réaliser…
          {d.arabic && <span className="nj-ar nj-ar-inline" dir="rtl" lang="ar">تخيّلوا معًا الفيلم الذي يمكن لفريقكم أن يصنعه…</span>}
        </p>
        <div className="nj-grid">
          {MISSION.map(([t, h, ar], i) => (
            <div key={t} className={`nj-card${i === 5 ? ' poster' : ''}`} style={{ '--i': i } as CSSProperties}>
              <p className="nj-num">{String(i + 1).padStart(2, '0')}</p>
              <h3>{t}</h3>
              {d.arabic ? <Ar d={d} className="nj-ar-card">{ar}</Ar> : <p className="nj-hint">{h}</p>}
            </div>
          ))}
        </div>
        <p className="nj-foot">
          🏆 À la fin, vote pour {cats.map((c) => c.label.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' et $1')}.
          {d.arabic && <span className="nj-ar nj-ar-inline" dir="rtl" lang="ar">في النهاية، صوّتوا لـ{cats.map(catAr).join(' و')}</span>}
        </p>
      </div>
    )
  else if (id === 'ceremonie')
    body = (
      <div className="nj-slide nj-affiche">
        <Beams />
        <div className="nj-center">
          <p className="nj-eyebrow nj-eyebrow-center">Deuxième partie</p>
          <Ar d={d} className="nj-ar-eyebrow">الجزء الثاني</Ar>
          <Trophy size={190} />
          <h1 className="nj-title nj-small">La cérémonie des Nejma</h1>
          <Ar d={d} className="nj-ar-title">حفل النجمة</Ar>
          <p className="nj-awards">Place aux avant-premières : chaque studio monte sur scène</p>
          <Ar d={d} className="nj-ar-awards">حان وقت العروض الأولى: كل استوديو يصعد إلى المنصّة</Ar>
        </div>
      </div>
    )
  else
    body = (
      <div className="nj-slide nj-affiche">
        <Beams />
        <div className="nj-center">
          <div className="nj-clap">🎬</div>
          <h1 className="nj-title nj-small">Silence… on tourne !</h1>
          <Ar d={d} className="nj-ar-title">هدوء… نبدأ التصوير!</Ar>
          <p className="nj-awards">{MISSION.map((m) => m[0].replace(/^L[ea’]\s?/, '')).join(' · ')}</p>
        </div>
      </div>
    )
  return (
    <>
      <div className="nj-glow" />
      {body}
      <Logo src={d.logo} />
    </>
  )
}

// ---------------------------------------------------------------- roue des avant-premières

const SEG_COLORS = ['var(--nj-accent)', '#e8c46a', '#3a2a18', '#c99a2e']

function wedge(i: number, n: number, r: number) {
  const a0 = ((i / n) * 360 - 90) * (Math.PI / 180)
  const a1 = (((i + 1) / n) * 360 - 90) * (Math.PI / 180)
  const large = 360 / n > 180 ? 1 : 0
  return `M0 0 L${r * Math.cos(a0)} ${r * Math.sin(a0)} A${r} ${r} 0 ${large} 1 ${r * Math.cos(a1)} ${r * Math.sin(a1)} Z`
}

export function Wheel({ d }: { d: ContestScreenData }) {
  const w = d.wheel
  const name = (t: number) => d.studios.find((s) => s.table === t)?.label ?? `Studio ${t}`
  const remaining = d.studios.map((s) => s.table).filter((t) => !d.presented.includes(t))
  // la roue montre les studios qui restaient au moment du tirage
  const pool = w.target ? w.pool : remaining
  const n = pool.length
  const [angle, setAngle] = useState(0)
  const [landed, setLanded] = useState(true)
  const done = useRef<number>(-1)

  useEffect(() => {
    if (!w.target || done.current === w.spin) return
    done.current = w.spin
    const idx = pool.indexOf(w.target)
    const seg = 360 / n
    const jitter = (Math.random() - 0.5) * seg * 0.6
    const final = 360 * 7 - (idx + 0.5) * seg + jitter
    const elapsed = serverNow() - w.at
    if (elapsed > SPIN_MS || n < 2) {
      // page rechargée après le tirage : on montre directement le résultat
      setAngle(final)
      setLanded(true)
      return
    }
    setLanded(false)
    let raf = 0
    let lastSeg = 0
    const start = performance.now() - Math.max(0, elapsed)
    const frame = (now: number) => {
      const x = Math.min(1, (now - start) / SPIN_MS)
      const a = final * (1 - Math.pow(1 - x, 4))
      setAngle(a)
      const s = Math.floor((a + seg / 2) / seg)
      if (s !== lastSeg) {
        lastSeg = s
        tick(0.25 + 0.2 * x)
      }
      if (x < 1) raf = requestAnimationFrame(frame)
      else {
        setLanded(true)
        cymbal(true)
      }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.spin, w.target])

  const R = 420
  const target = w.target && landed ? w.target : null
  return (
    <div className="nj-wheel-wrap">
      <div className="nj-glow" />
      <p className="nj-eyebrow nj-wheel-eyebrow">Les avant-premières · {d.presented.length - (w.target ? 1 : 0)} / {d.studios.length} studios passés</p>
      <div className={`nj-wheel${target ? ' landed' : ''}`}>
        <svg width={R * 2 + 40} height={R * 2 + 40} viewBox={`${-R - 20} ${-R - 20} ${R * 2 + 40} ${R * 2 + 40}`}>
          <circle r={R + 14} fill="#2a1f14" stroke="#e8c46a" strokeWidth="6" />
          <g style={{ transform: `rotate(${angle}deg)` }}>
            {n === 1 && <circle r={R} fill={SEG_COLORS[0]} />}
            {n > 1 &&
              pool.map((t, i) => (
                <path key={t} d={wedge(i, n, R)} fill={SEG_COLORS[i % (n % 4 === 1 ? 3 : 4)]} stroke="#120e0a" strokeWidth="3" />
              ))}
            {pool.map((t, i) => {
              const mid = ((i + 0.5) / n) * 360
              const dark = SEG_COLORS[i % (n % 4 === 1 ? 3 : 4)] === '#e8c46a' || SEG_COLORS[i % (n % 4 === 1 ? 3 : 4)] === '#c99a2e'
              return (
                <g key={t} transform={`rotate(${mid}) translate(0 ${-R * 0.58}) rotate(${n > 6 ? (mid > 180 ? 90 : -90) : 0})`}>
                  <text className="nj-wheel-text" textAnchor="middle" dominantBaseline="middle" fill={dark ? '#1a120a' : '#f5efe6'} fontSize={n > 8 ? 30 : 38}>
                    {name(t).length > 16 ? name(t).slice(0, 15) + '…' : name(t)}
                  </text>
                </g>
              )
            })}
          </g>
          <circle r="70" fill="#120e0a" stroke="#e8c46a" strokeWidth="6" />
          <text textAnchor="middle" dominantBaseline="central" fontSize="64">
            ⭐
          </text>
          <polygon points={`-34,${-R - 34} 34,${-R - 34} 0,${-R + 40}`} fill="#fff1b8" stroke="#9c6f17" strokeWidth="4" />
        </svg>
      </div>
      {target ? (
        <div className="nj-called">
          <div className="nj-called-sub">Sur scène</div>
          <Ar d={d} className="nj-ar-called">على المنصّة</Ar>
          <div className="nj-called-name">{name(target)}</div>
        </div>
      ) : (
        !w.target && (
          <div className="nj-called nj-waiting">
            <div className="nj-called-sub">{d.presented.length === 0 ? 'Qui ouvre le bal ?' : remaining.length ? 'Studio suivant…' : 'Tous les studios sont passés 🎉'}</div>
            <Ar d={d} className="nj-ar-called">{d.presented.length === 0 ? 'من يفتتح العرض؟' : remaining.length ? 'الاستوديو التالي…' : 'مرّت كل الاستوديوهات 🎉'}</Ar>
          </div>
        )
      )}
      <Logo src={d.logo} />
    </div>
  )
}

// ---------------------------------------------------------------- chrono sur scène

export function Stage({ d }: { d: ContestScreenData }) {
  useTick(200)
  const t = d.timer
  const left = timerLeft(t)
  const prev = useRef(left)
  useEffect(() => {
    if (prev.current > 0 && left === 0 && t.endsAt) gong()
    prev.current = left
  })
  const name = d.wheel.target ? d.studios.find((s) => s.table === d.wheel.target)?.label : ''
  const ratio = t.duration ? left / t.duration : 0
  const R = 300
  const C = 2 * Math.PI * R
  const over = left === 0
  const hurry = !over && left <= 30000
  return (
    <div className={`nj-stage${hurry ? ' hurry' : ''}${over ? ' over' : ''}`}>
      <div className="nj-glow" />
      <p className="nj-eyebrow">Avant-première · {d.presented.length} / {d.studios.length}</p>
      <div className="nj-stage-name">{name}</div>
      <div className="nj-clock">
        <svg width={R * 2 + 60} height={R * 2 + 60} viewBox={`${-R - 30} ${-R - 30} ${R * 2 + 60} ${R * 2 + 60}`}>
          <circle r={R} fill="none" stroke="#2e2318" strokeWidth="26" />
          <circle
            r={R}
            fill="none"
            stroke={hurry || over ? 'var(--nj-accent)' : '#e8c46a'}
            strokeWidth="26"
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - ratio)}
            transform="rotate(-90)"
            style={{ transition: 'stroke-dashoffset 0.25s linear' }}
          />
        </svg>
        <div className="nj-clock-text">
          {over ? 'Coupez !' : fmt(left)}
          {over && <Ar d={d} className="nj-ar-over">انتهى الوقت!</Ar>}
        </div>
      </div>
      {!t.endsAt && !over && left < t.duration && <div className="nj-paused">⏸ Pause</div>}
      <Logo src={d.logo} />
    </div>
  )
}
