/**
 * La Machine à idées (MetaBlob) : atelier d'idéation sur téléphone.
 *   Étape 1 · Défi      : l'animateur saisit la question, le contexte, les limites, les manches.
 *   Étape 2 · Diverger  : manches chronométrées, une carte de contrainte par manche, idées courtes,
 *                         rebonds (« inspirée de »), points et classement des pseudonymes.
 * Les participants sont anonymes : un animal tiré au sort par téléphone (x-uid).
 * L'animateur pilote avec la clé de l'atelier (x-key).
 */
import crypto from 'node:crypto'

export const FAMILIES = {
  inversion: 'Faire l’inverse',
  secteur: 'Copier un autre métier',
  extreme: 'Contrainte extrême',
  futur: 'Client du futur',
}

// Cartes de réserve (sans IA, ou si l'IA ne répond pas) : [la question, ce qu'elle veut dire concrètement]
const RESERVE = {
  inversion: [
    ['Et si on faisait le contraire de d’habitude ?', 'Prends une chose qu’on fait toujours pareil, et imagine l’inverse. Ex. : au lieu d’aller chercher les clients, ce sont eux qui viennent à nous.'],
    ['Et si le client le faisait lui-même ?', 'Ex. : le client crée ou personnalise lui-même son produit, sur place ou en ligne.'],
    ['Et si c’était gratuit pour le client ?', 'Qui paierait à sa place ? Un partenaire, un sponsor, une option payante ?'],
    ['Comment être sûrs de tout rater ?', 'Donne les pires idées possibles. Puis retourne-les : leur contraire est souvent une bonne idée.'],
    ['Et si on arrêtait une chose qu’on fait toujours ?', 'Un produit, une étape, une habitude : qu’est-ce qu’on gagnerait à ne plus le faire ?'],
  ],
  secteur: [
    ['Comment ferait Glovo ?', 'Commande en 2 clics, livré en 30 minutes, suivi en direct sur le téléphone. Qu’est-ce qu’on peut lui emprunter ?'],
    ['Comment ferait un parc d’attractions ?', 'Il transforme l’attente en moment amusant et chaque visite en souvenir. Comment faire pareil chez nous ?'],
    ['Comment ferait une compagnie aérienne low-cost ?', 'Un prix de base très bas, et chaque option se paie en plus. Ça donnerait quoi chez nous ?'],
    ['Comment ferait un restaurant ?', 'Un menu du jour, une cuisine qu’on voit, des habitués qu’on connaît par leur prénom. Qu’est-ce qu’on peut copier ?'],
    ['Comment ferait Netflix ?', 'Un abonnement mensuel et des suggestions selon ce qu’on aime. Est-ce que ça marcherait chez nous ?'],
    ['Comment ferait Ikea ?', 'Le client voit tout dans un magasin-exposition, choisit, emporte et monte lui-même pour payer moins cher.'],
  ],
  extreme: [
    ['Et avec 10 fois moins d’argent ?', 'Le budget est divisé par 10. Qu’est-ce qu’on fait quand même ?'],
    ['Il faut commencer demain matin.', 'Qu’est-ce qu’on peut lancer tout de suite, sans rien acheter ni recruter ?'],
    ['Une seule personne pour tout faire.', 'Comment s’organiser si on n’est qu’un ?'],
    ['Et avec 100 fois plus de clients ?', 'Qu’est-ce qui ne tiendrait plus ? Comment faire pour que ça marche quand même ?'],
    ['Sans téléphone ni ordinateur.', 'Interdit d’utiliser un écran : comment fait-on ?'],
  ],
  futur: [
    ['Ton client en 2030', 'Qu’attendra-t-il de toi dans quelques années, qu’il ne demande pas encore aujourd’hui ?'],
    ['Ton client a 20 ans.', 'Il vit sur son téléphone, Instagram et TikTok. Comment lui donner envie ?'],
    ['Ton client est très pressé.', 'Il n’a que 5 minutes à te consacrer. Que lui proposes-tu ?'],
    ['Ton client habite loin.', 'Il ne peut jamais venir sur place. Comment le servir quand même ?'],
    ['Ton futur concurrent', 'Une nouvelle entreprise arrive en 2030 et te prend tes clients. Que fait-elle de mieux que toi ?'],
  ],
}

const ANIMALS = [
  ['Renard', '🦊'], ['Loutre', '🦦'], ['Panda', '🐼'], ['Koala', '🐨'], ['Hibou', '🦉'], ['Tigre', '🐯'],
  ['Pingouin', '🐧'], ['Dauphin', '🐬'], ['Girafe', '🦒'], ['Zèbre', '🦓'], ['Lion', '🦁'], ['Castor', '🦫'],
  ['Hérisson', '🦔'], ['Flamant', '🦩'], ['Paon', '🦚'], ['Perroquet', '🦜'], ['Pieuvre', '🐙'], ['Tortue', '🐢'],
  ['Baleine', '🐳'], ['Abeille', '🐝'], ['Papillon', '🦋'], ['Chameau', '🐫'], ['Éléphant', '🐘'], ['Kangourou', '🦘'],
  ['Lama', '🦙'], ['Raton', '🦝'], ['Écureuil', '🐿️'], ['Lapin', '🐰'], ['Grenouille', '🐸'], ['Crocodile', '🐊'],
]

const GRACE = 5000 // une idée tapée juste avant le gong est acceptée

export function mountIdees(r, { db, save, str, num, uidOf }) {
  db.ateliers ??= {}
  for (const a of Object.values(db.ateliers)) for (const c of a.cards ?? []) c.label = FAMILIES[c.family] ?? c.label
  const newKey = () => crypto.randomBytes(12).toString('base64url')
  const freeCode = () => {
    const used = new Set(Object.values(db.ateliers).map((a) => a.code))
    for (;;) {
      const c = String(100000 + crypto.randomInt(900000))
      if (!used.has(c)) return c
    }
  }
  const byCode = (code) => Object.values(db.ateliers).find((a) => a.code === String(code))

  const timeLeft = (a) => (a.timer.endsAt ? Math.max(0, a.timer.endsAt - Date.now()) : a.timer.left)
  const isOpen = (a) => a.phase === 'round' && (!a.timer.endsAt || Date.now() < a.timer.endsAt + GRACE)

  /** Points : +1 par idée, +2 quand un autre participant rebondit dessus, +3 si jugée originale (IA) */
  function scores(a) {
    const pts = {}
    const add = (uid, n) => {
      if (uid && a.players[uid]) pts[uid] = (pts[uid] ?? 0) + n
    }
    const byId = Object.fromEntries(a.ideas.map((i) => [i.id, i]))
    for (const i of a.ideas) {
      if (i.hidden) continue
      add(i.uid, 1)
      if (i.original) add(i.uid, 3)
      const src = i.inspiredBy && byId[i.inspiredBy]
      if (src && !src.hidden && src.uid && src.uid !== i.uid) add(src.uid, 2)
    }
    return Object.entries(a.players)
      .map(([uid, p]) => ({ uid, pseudo: p.pseudo, emoji: p.emoji, points: pts[uid] ?? 0, ideas: a.ideas.filter((i) => i.uid === uid && !i.hidden).length }))
      .sort((x, y) => y.points - x.points || y.ideas - x.ideas || x.pseudo.localeCompare(y.pseudo))
  }

  function drawCard(a) {
    const fams = a.families.length ? a.families : Object.keys(FAMILIES)
    // familles à tour de rôle, sans répéter une carte déjà tirée
    const family = fams[(a.round - 1 + fams.length) % fams.length]
    const seen = new Set(a.cards.map((c) => c.text))
    const pool = RESERVE[family].filter(([t]) => !seen.has(t))
    const list = pool.length ? pool : RESERVE[family]
    const [text, hint] = list[crypto.randomInt(list.length)]
    const card = { round: a.round, family, label: FAMILIES[family], text, hint, source: 'reserve' }
    a.cards = a.cards.filter((c) => c.round !== a.round)
    a.cards.push(card)
    return card
  }

  const publicIdea = (i) => ({
    id: i.id,
    text: i.text,
    pseudo: i.pseudo,
    emoji: i.emoji,
    round: i.round,
    inspiredBy: i.inspiredBy ?? null,
    source: i.source,
    original: !!i.original,
    at: i.at,
  })

  /** Ce que voient les téléphones et la projection (sans clé) */
  function publicState(a, uid) {
    const board = scores(a)
    const me = uid && a.players[uid] ? board.find((b) => b.uid === uid) : null
    return {
      code: a.code,
      title: a.title,
      defi: a.defi,
      rounds: a.rounds,
      phase: a.phase,
      round: a.round,
      timer: { endsAt: a.timer.endsAt, left: timeLeft(a), duration: a.timer.duration },
      open: isOpen(a),
      card: a.cards.find((c) => c.round === a.round) ?? null,
      ideas: a.ideas.filter((i) => !i.hidden).map(publicIdea),
      board: board.map(({ uid: _u, ...b }) => b),
      players: Object.keys(a.players).length,
      me: me ? { pseudo: me.pseudo, emoji: me.emoji, points: me.points, rank: board.indexOf(me) + 1, mine: a.ideas.filter((i) => i.uid === uid).map((i) => i.id) } : null,
      now: Date.now(),
    }
  }

  function atelierOf(req, res) {
    const a = db.ateliers[req.params.id]
    if (!a) {
      res.status(404).json({ error: 'Atelier introuvable' })
      return null
    }
    if (req.get('x-key') !== a.key) {
      res.status(403).json({ error: 'Lien animateur invalide' })
      return null
    }
    return a
  }
  function atelierOfCode(req, res) {
    const a = byCode(req.params.code)
    if (!a) res.status(404).json({ error: 'Code inconnu' })
    return a
  }

  // ----- animateur -----
  r.post('/api/idees', (req, res) => {
    if (Object.keys(db.ateliers).length >= 300) return res.status(429).json({ error: 'Trop d’ateliers' })
    const id = crypto.randomBytes(5).toString('hex')
    const a = (db.ateliers[id] = {
      id,
      key: newKey(),
      code: freeCode(),
      title: str(req.body?.title, 80) || 'Atelier',
      createdAt: Date.now(),
      defi: { question: '', context: '', limits: '' },
      rounds: { count: 3, minutes: 4 },
      families: Object.keys(FAMILIES),
      phase: 'setup', // setup → round → break → round … → done
      round: 0,
      timer: { endsAt: null, left: 4 * 60000, duration: 4 * 60000 },
      cards: [],
      players: {},
      ideas: [],
    })
    save()
    res.json({ id, key: a.key, code: a.code })
  })

  r.get('/api/idees/:id', (req, res) => {
    const a = atelierOf(req, res)
    if (!a) return
    res.json({
      ...publicState(a),
      id: a.id,
      families: a.families,
      familyLabels: FAMILIES,
      allIdeas: a.ideas.map((i) => ({ ...publicIdea(i), hidden: !!i.hidden })),
      cards: a.cards,
    })
  })

  r.post('/api/idees/:id', (req, res) => {
    const a = atelierOf(req, res)
    if (!a) return
    const b = req.body ?? {}
    if (b.title !== undefined) a.title = str(b.title, 80) || 'Atelier'
    if (b.defi) {
      a.defi = {
        question: str(b.defi.question ?? a.defi.question, 300),
        context: str(b.defi.context ?? a.defi.context, 3000),
        limits: str(b.defi.limits ?? a.defi.limits, 1500),
      }
    }
    if (b.rounds) {
      a.rounds = {
        count: Math.min(8, Math.max(1, Math.round(num(b.rounds.count, a.rounds.count)))),
        minutes: Math.min(30, Math.max(1, num(b.rounds.minutes, a.rounds.minutes))),
      }
      if (a.phase !== 'round') a.timer = { endsAt: null, left: a.rounds.minutes * 60000, duration: a.rounds.minutes * 60000 }
    }
    if (Array.isArray(b.families)) {
      const f = b.families.filter((x) => FAMILIES[x])
      if (f.length) a.families = f
    }
    const dur = a.rounds.minutes * 60000
    switch (b.action) {
      case 'start': // manche suivante
        if (a.phase === 'round' || a.round >= a.rounds.count) break
        a.round++
        a.phase = 'round'
        a.timer = { endsAt: Date.now() + dur, left: dur, duration: dur }
        drawCard(a)
        break
      case 'pause':
        if (a.phase === 'round' && a.timer.endsAt) a.timer = { ...a.timer, left: timeLeft(a), endsAt: null }
        break
      case 'resume':
        if (a.phase === 'round' && !a.timer.endsAt) a.timer = { ...a.timer, endsAt: Date.now() + a.timer.left }
        break
      case 'addTime':
        if (a.phase !== 'round') break
        if (a.timer.endsAt) a.timer.endsAt = Math.max(a.timer.endsAt, Date.now()) + 60000
        else a.timer.left += 60000
        a.timer.duration += 60000
        break
      case 'stop': // fin de la manche
        if (a.phase !== 'round') break
        a.phase = a.round >= a.rounds.count ? 'done' : 'break'
        a.timer = { ...a.timer, endsAt: null, left: 0 }
        break
      case 'redraw':
        if (a.round > 0) drawCard(a)
        break
      case 'finish':
        a.phase = 'done'
        a.timer = { ...a.timer, endsAt: null, left: 0 }
        break
      case 'reopen': // une manche de plus après la fin
        if (a.phase === 'done') {
          a.rounds.count = Math.max(a.rounds.count, a.round + 1)
          a.phase = 'break'
        }
        break
      case 'reset': // tout effacer (essai) : idées, participants, manches
        a.phase = 'setup'
        a.round = 0
        a.timer = { endsAt: null, left: dur, duration: dur }
        a.cards = []
        a.players = {}
        a.ideas = []
        break
    }
    // plan B : post-it saisis par l'animateur (une idée par ligne)
    if (typeof b.addIdeas === 'string') {
      for (const line of b.addIdeas.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 100)) {
        a.ideas.push({ id: crypto.randomBytes(4).toString('hex'), uid: null, pseudo: 'Post-it', emoji: '📝', text: str(line, 280), round: a.round, at: Date.now(), source: 'postit' })
      }
    }
    if (b.hideIdea || b.showIdea) {
      const i = a.ideas.find((x) => x.id === (b.hideIdea || b.showIdea))
      if (i) i.hidden = !!b.hideIdea
    }
    if (b.editIdea?.id) {
      const i = a.ideas.find((x) => x.id === b.editIdea.id)
      const t = str(b.editIdea.text, 280).trim()
      if (i && t) i.text = t
    }
    save()
    res.json({ ok: true })
  })

  // ----- téléphones et projection -----
  r.get('/api/idees/c/:code', (req, res) => {
    const a = atelierOfCode(req, res)
    if (a) res.json(publicState(a, uidOf(req)))
  })

  r.post('/api/idees/c/:code/join', (req, res) => {
    const a = atelierOfCode(req, res)
    if (!a) return
    const uid = uidOf(req)
    if (!uid) return res.status(400).json({ error: 'Téléphone non reconnu' })
    if (!a.players[uid]) {
      if (Object.keys(a.players).length >= 200) return res.status(429).json({ error: 'Atelier complet' })
      const taken = new Set(Object.values(a.players).map((p) => p.pseudo))
      const free = ANIMALS.filter(([n]) => !taken.has(n))
      let pick
      if (free.length) pick = free[crypto.randomInt(free.length)]
      else {
        const [n, e] = ANIMALS[crypto.randomInt(ANIMALS.length)]
        let k = 2
        while (taken.has(`${n} ${k}`)) k++
        pick = [`${n} ${k}`, e]
      }
      a.players[uid] = { pseudo: pick[0], emoji: pick[1], at: Date.now() }
      save()
    }
    res.json(publicState(a, uid))
  })

  r.post('/api/idees/c/:code/ideas', (req, res) => {
    const a = atelierOfCode(req, res)
    if (!a) return
    const p = a.players[uidOf(req)]
    if (!p) return res.status(403).json({ error: 'Rejoignez d’abord l’atelier' })
    if (!isOpen(a)) return res.status(409).json({ error: 'La manche est terminée' })
    const text = str(req.body?.text, 280).trim()
    if (text.length < 2) return res.status(400).json({ error: 'Idée trop courte' })
    const mine = a.ideas.filter((i) => i.uid === uidOf(req))
    if (mine.some((i) => i.text.toLowerCase() === text.toLowerCase())) return res.status(409).json({ error: 'Idée déjà envoyée' })
    if (mine.length >= 150) return res.status(429).json({ error: 'Trop d’idées' })
    const inspired = a.ideas.find((i) => i.id === req.body?.inspiredBy && !i.hidden)
    a.ideas.push({
      id: crypto.randomBytes(4).toString('hex'),
      uid: uidOf(req),
      pseudo: p.pseudo,
      emoji: p.emoji,
      text,
      round: a.round,
      at: Date.now(),
      source: 'participant',
      inspiredBy: inspired ? inspired.id : null,
    })
    save()
    res.json(publicState(a, uidOf(req)))
  })
}
