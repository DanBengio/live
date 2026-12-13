/** La Machine à idées (MetaBlob) : appels au serveur (server/idees.js) */
import { useEffect, useState } from 'react'
import { uid as makeId } from './ids'

export interface Defi {
  question: string
  context: string
  limits: string
}
export interface Card {
  round: number
  family: string
  label: string
  text: string
  /** ce que la carte veut dire concrètement */
  hint?: string
  source: string
}
export interface Idea {
  id: string
  text: string
  pseudo: string
  emoji: string
  round: number
  inspiredBy: string | null
  source: 'participant' | 'postit' | 'machine'
  original: boolean
  at: number
  hidden?: boolean
}
export interface Ranked {
  pseudo: string
  emoji: string
  points: number
  ideas: number
}
export type Phase = 'setup' | 'round' | 'break' | 'done'
export interface PublicState {
  code: string
  title: string
  defi: Defi
  rounds: { count: number; minutes: number }
  phase: Phase
  round: number
  timer: { endsAt: number | null; left: number; duration: number }
  open: boolean
  card: Card | null
  ideas: Idea[]
  board: Ranked[]
  players: number
  me: { pseudo: string; emoji: string; points: number; rank: number; mine: string[] } | null
  now: number
}
export interface HostState extends PublicState {
  id: string
  families: string[]
  familyLabels: Record<string, string>
  allIdeas: Idea[]
  cards: Card[]
}

function myUid(): string {
  try {
    let id = localStorage.getItem('live-app-uid')
    if (!id) {
      id = makeId(20)
      localStorage.setItem('live-app-uid', id)
    }
    return id
  } catch {
    return makeId(20)
  }
}
const UID = myUid()

async function call<T>(method: string, url: string, key?: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-uid': UID }
  if (key) headers['x-key'] = key
  const r = await fetch(url, { method, headers, cache: 'no-cache', body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(data.error ?? `Erreur ${r.status}`), { status: r.status })
  return data as T
}
const C = (code: string) => `/api/idees/c/${encodeURIComponent(code)}`
const A = (id: string) => `/api/idees/${encodeURIComponent(id)}`

export const ideesApi = {
  create: (title: string) => call<{ id: string; key: string; code: string }>('POST', '/api/idees', undefined, { title }),
  host: (id: string, key: string) => call<HostState>('GET', A(id), key),
  update: (id: string, key: string, body: Record<string, unknown>) => call<{ ok: true }>('POST', A(id), key, body),
  state: (code: string) => call<PublicState>('GET', C(code)),
  join: (code: string) => call<PublicState>('POST', `${C(code)}/join`),
  send: (code: string, text: string, inspiredBy: string | null) => call<PublicState>('POST', `${C(code)}/ideas`, undefined, { text, inspiredBy }),
}

/** Adresse publique (QR code) : sur le PC en local, l'adresse Wi-Fi donnée par le serveur */
let origin = location.origin
const ready = fetch('/api/info')
  .then((r) => r.json())
  .then((i: { publicUrl?: string }) => {
    if (i.publicUrl) origin = i.publicUrl.replace(/\/$/, '')
  })
  .catch(() => {})
export function usePublicOrigin() {
  const [o, setO] = useState(origin)
  useEffect(() => {
    ready.then(() => setO(origin))
  }, [])
  return o
}

/** écart entre l'horloge du serveur et celle de cet appareil */
let skew = 0
export const syncClock = (serverNow: number) => {
  skew = serverNow - Date.now()
}
export const timeLeft = (t: PublicState['timer']) => (t.endsAt ? Math.max(0, t.endsAt - (Date.now() + skew)) : t.left)
export const fmt = (ms: number) => {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Interroge régulièrement ; undefined = chargement, null = introuvable / lien invalide */
export function usePoll<T>(load: () => Promise<T>, ms: number, deps: unknown[]): [T | null | undefined, () => void, boolean] {
  const [data, setData] = useState<T | null | undefined>(undefined)
  const [offline, setOffline] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const run = async () => {
      try {
        const d = await load()
        if (!stop) {
          setData(d)
          setOffline(false)
        }
      } catch (e) {
        const status = (e as { status?: number }).status
        if (!stop && (status === 404 || status === 403)) setData(null)
        else if (!stop) setOffline(true)
      }
      if (!stop) timer = setTimeout(run, ms)
    }
    run()
    return () => {
      stop = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return [data, () => setTick((t) => t + 1), offline]
}

export function useTick(ms = 250) {
  const [, set] = useState(0)
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms)
    return () => clearInterval(t)
  }, [ms])
}

/** Ateliers ouverts sur cet ordinateur (clé animateur gardée ici, jamais affichée) */
export interface KnownAtelier {
  id: string
  key: string
  code: string
  title: string
  at: number
}
export function knownAteliers(): KnownAtelier[] {
  try {
    return JSON.parse(localStorage.getItem('idees-ateliers') ?? '[]')
  } catch {
    return []
  }
}
export function rememberAtelier(a: Omit<KnownAtelier, 'at'>) {
  try {
    const list = knownAteliers().filter((x) => x.id !== a.id)
    list.unshift({ ...a, at: Date.now() })
    localStorage.setItem('idees-ateliers', JSON.stringify(list.slice(0, 50)))
  } catch {
    /* rien */
  }
}
