'use strict';
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const QUESTIONS = require('./questions');

// ───────────────────────── Configuración ─────────────────────────
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0'; // en producción detrás de Caddy: 127.0.0.1
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const POINTS_PER_QUESTION = 20; // 5 preguntas × 20 = 100 puntos
const GRACE_MS = 1500; // tolerancia por latencia de red al responder en el último instante
const TOTAL = QUESTIONS.length;
const LIMITS = { questionSeconds: [5, 120], sessionMinutes: [1, 240] };

// ───────────────────────── Base de datos (SQLite) ─────────────────────────
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'game.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS players (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    name_key      TEXT    NOT NULL UNIQUE,   -- nombre normalizado: impide registrarse dos veces
    token         TEXT    NOT NULL UNIQUE,   -- cookie del dispositivo
    created_at    INTEGER NOT NULL,
    current_q     INTEGER NOT NULL DEFAULT 0,
    q_started_at  INTEGER,                   -- cuándo se mostró la pregunta actual (hora del servidor)
    total_score   INTEGER NOT NULL DEFAULT 0,
    total_time_ms INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS answers (
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    q_index   INTEGER NOT NULL,
    option    INTEGER,                       -- NULL = sin respuesta (tiempo agotado)
    correct   INTEGER NOT NULL,
    points    INTEGER NOT NULL,
    time_ms   INTEGER NOT NULL,
    PRIMARY KEY (player_id, q_index)
  );
`);
db.exec('PRAGMA foreign_keys = ON');

const DEFAULTS = { questionSeconds: 20, sessionMinutes: 10, startedAt: 0, endsAt: 0, stopped: 0 };
const getSettings = () => {
  const s = { ...DEFAULTS };
  for (const r of db.prepare('SELECT key, value FROM settings').all()) s[r.key] = Number(r.value);
  return s;
};
const setSetting = (key, value) =>
  db
    .prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));

const tx = (fn) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
};

// waiting → running → finished
const getPhase = (s, now = Date.now()) => {
  if (!s.startedAt) return 'waiting';
  if (s.stopped || now >= s.endsAt) return 'finished';
  return 'running';
};

// ───────────────────────── Utilidades ─────────────────────────
const normalizeName = (n) =>
  n
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const cleanName = (n) =>
  String(n ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const parseCookies = (req) =>
  Object.fromEntries(
    (req.headers.cookie || '')
      .split(';')
      .map((c) => c.trim().split('='))
      .filter((p) => p[0])
      .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])
  );

const setCookie = (req, res, name, value, maxAgeSec) =>
  res.append(
    'Set-Cookie',
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${req.secure ? '; Secure' : ''}`
  );

const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

const lanUrls = () => {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list || [])
      if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${PORT}`);
  return out;
};

// ───────────────────────── Lógica del juego ─────────────────────────
const getPlayerById = (id) => db.prepare('SELECT * FROM players WHERE id = ?').get(id);
const getPlayerByToken = (t) => (t ? db.prepare('SELECT * FROM players WHERE token = ?').get(t) : undefined);

// Orden: más puntos → menos tiempo → quien se registró primero.
// En el desempate, cada pregunta sin responder cuenta como el tiempo límite completo,
// para que quien respondió menos preguntas no "gane" el desempate por tener menos tiempo acumulado.
const leaderboard = () => {
  const limitMs = getSettings().questionSeconds * 1000;
  const rows = db
    .prepare(
      `SELECT id, name, total_score AS score, total_time_ms AS timeMs, current_q AS answered
         FROM players`
    )
    .all();
  const effective = (r) => r.timeMs + (TOTAL - r.answered) * limitMs;
  return rows.sort((a, b) => b.score - a.score || effective(a) - effective(b) || a.id - b.id);
};

// Orden de preguntas de cada jugador: aleatorio, pero estable (recargar muestra la misma pregunta) y que otros no pueden predecir.
// Se deriva del token secreto de su cookie. Las preguntas que ya respondió van siempre primero, en el orden en que las respondió
// (así un jugador que ya iba a la mitad cuando se actualizó el servidor nunca recibe una pregunta repetida).
const shuffledFor = (token) => {
  const bytes = crypto.createHash('sha256').update(token).digest();
  const order = QUESTIONS.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
};
const questionOrder = (player) => {
  const answered = db
    .prepare('SELECT q_index FROM answers WHERE player_id = ? ORDER BY rowid')
    .all(player.id)
    .map((r) => r.q_index);
  return [...answered, ...shuffledFor(player.token).filter((id) => !answered.includes(id))];
};

// qid = id de la pregunta (posición en questions.js); player.current_q = cuántas lleva respondidas (su paso actual)
const recordAnswer = (player, qid, option, correct, points, timeMs) =>
  tx(() => {
    db.prepare(
      'INSERT INTO answers(player_id,q_index,option,correct,points,time_ms) VALUES(?,?,?,?,?,?)'
    ).run(player.id, qid, option, correct ? 1 : 0, points, timeMs);
    db.prepare(
      `UPDATE players SET current_q = current_q + 1, q_started_at = NULL,
              total_score = total_score + ?, total_time_ms = total_time_ms + ? WHERE id = ?`
    ).run(points, timeMs, player.id);
  });

// index = paso del jugador (1ª, 2ª… pregunta que ve), no el id interno de la pregunta
const publicQuestion = (index, qid, remainingMs, limitMs) => {
  const q = QUESTIONS[qid];
  return { index, clue: q.clue, emojis: q.emojis, options: q.options, remainingMs, limitMs };
};

// Estado completo que ve un jugador. Aquí el servidor es la única fuente de verdad del reloj.
function stateFor(player) {
  const now = Date.now();
  const s = getSettings();
  const phase = getPhase(s, now);
  const state = {
    phase,
    serverNow: now,
    endsAt: s.endsAt || null,
    total: TOTAL,
    pointsPerQuestion: POINTS_PER_QUESTION,
    questionSeconds: s.questionSeconds,
  };
  if (!player) return state;

  const limitMs = s.questionSeconds * 1000;

  if (phase === 'running' && player.current_q < TOTAL) {
    // Si el jugador se fue/recargó y se le acabó el tiempo, se registra como "sin respuesta".
    if (player.q_started_at && now - player.q_started_at > limitMs + GRACE_MS) {
      recordAnswer(player, questionOrder(player)[player.current_q], null, false, 0, limitMs);
      player = getPlayerById(player.id);
    }
    if (player.current_q < TOTAL) {
      if (!player.q_started_at) {
        db.prepare('UPDATE players SET q_started_at = ? WHERE id = ?').run(now, player.id);
        player.q_started_at = now;
      }
      const remaining = Math.max(0, limitMs - (now - player.q_started_at));
      state.question = publicQuestion(player.current_q, questionOrder(player)[player.current_q], remaining, limitMs);
    }
  }

  state.player = {
    name: player.name,
    answered: player.current_q,
    completed: player.current_q >= TOTAL,
  };
  // El puntaje solo se revela cuando termina el tiempo total (ni siquiera viaja por la red antes)
  if (phase === 'finished') state.player.score = player.total_score;

  if (phase === 'finished') {
    const board = leaderboard();
    state.rank = board.findIndex((r) => r.id === player.id) + 1;
    state.totalPlayers = board.length;
    state.top3 = board.slice(0, 3).map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, timeMs: r.timeMs }));
  }
  return state;
}

// ───────────────────────── Servidor HTTP ─────────────────────────
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, linklocal, uniquelocal'); // req.secure correcto tras Caddy/nginx/Docker
app.use(express.json({ limit: '5kb' }));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// ---- Jugador ----
app.post('/api/register', (req, res) => {
  const existing = getPlayerByToken(parseCookies(req).pid);
  if (existing) return res.json(stateFor(existing)); // mismo dispositivo: retoma donde iba

  const s = getSettings();
  if (getPhase(s) === 'finished') return res.status(409).json({ error: 'El juego ya terminó.' });

  const name = cleanName(req.body?.name);
  if (name.length < 2 || name.length > 40)
    return res.status(400).json({ error: 'Escribe tu nombre (entre 2 y 40 caracteres).' });

  const token = crypto.randomBytes(24).toString('hex');
  try {
    db.prepare('INSERT INTO players(name,name_key,token,created_at) VALUES(?,?,?,?)').run(
      name,
      normalizeName(name),
      token,
      Date.now()
    );
  } catch (e) {
    if (String(e.message).includes('UNIQUE'))
      return res.status(409).json({ error: 'Ese nombre ya participó. Cada persona puede jugar una sola vez.' });
    throw e;
  }
  setCookie(req, res, 'pid', token, 7 * 24 * 3600);
  res.json(stateFor(getPlayerByToken(token)));
});

app.get('/api/me', (req, res) => {
  res.json(stateFor(getPlayerByToken(parseCookies(req).pid)));
});

app.post('/api/answer', (req, res) => {
  const player = getPlayerByToken(parseCookies(req).pid);
  if (!player) return res.status(401).json({ error: 'No estás registrado.' });

  const now = Date.now();
  const s = getSettings();
  const conflict = (msg) => res.status(409).json({ error: msg, state: stateFor(player) });

  if (getPhase(s, now) !== 'running') return conflict('El juego no está activo.');
  const { q, option } = req.body || {};
  if (player.current_q >= TOTAL || q !== player.current_q || !player.q_started_at)
    return conflict('Esa pregunta ya no está disponible.');

  const qid = questionOrder(player)[q];
  const question = QUESTIONS[qid];
  const limitMs = s.questionSeconds * 1000;
  const elapsed = now - player.q_started_at;
  const chosen = Number.isInteger(option) && option >= 0 && option < question.options.length ? option : null;
  const timedOut = chosen === null || elapsed > limitMs + GRACE_MS;
  const correct = !timedOut && chosen === question.answer;

  // 20 puntos al instante, bajando linealmente hasta 1 punto justo al agotarse el tiempo.
  const effective = Math.min(elapsed, limitMs);
  const points = correct ? Math.max(1, Math.ceil(POINTS_PER_QUESTION * (1 - effective / limitMs))) : 0;

  recordAnswer(player, qid, timedOut ? null : chosen, correct, points, effective);
  // Sin puntos ni total: el puntaje se muestra solo al final del juego
  res.json({ correct, timedOut, correctIndex: question.answer });
});

// ---- Pantalla pública ----
app.get('/api/public', (req, res) => {
  const s = getSettings();
  const now = Date.now();
  const phase = getPhase(s, now);
  const board = leaderboard();
  const out = {
    phase,
    serverNow: now,
    endsAt: s.endsAt || null,
    questionSeconds: s.questionSeconds,
    sessionMinutes: s.sessionMinutes,
    players: board.length,
    completed: board.filter((r) => r.answered >= TOTAL).length,
    joinUrls: lanUrls(),
  };
  if (phase === 'finished')
    out.top3 = board.slice(0, 3).map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, timeMs: r.timeMs }));
  res.json(out);
});

// ---- Administración ----
const adminSessions = new Map(); // token → expira
const isAdmin = (req) => {
  const t = parseCookies(req).adm;
  const exp = t && adminSessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) {
    adminSessions.delete(t);
    return false;
  }
  return true;
};
const requireAdmin = (req, res, next) =>
  isAdmin(req) ? next() : res.status(401).json({ error: 'No autorizado.' });

app.post('/api/admin/login', (req, res) => {
  if (!safeEqual(req.body?.password ?? '', ADMIN_PASSWORD))
    return res.status(401).json({ error: 'Contraseña incorrecta.' });
  const t = crypto.randomBytes(24).toString('hex');
  adminSessions.set(t, Date.now() + 12 * 3600 * 1000);
  setCookie(req, res, 'adm', t, 12 * 3600);
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  adminSessions.delete(parseCookies(req).adm);
  setCookie(req, res, 'adm', '', 0);
  res.json({ ok: true });
});

const adminState = () => {
  const s = getSettings();
  const now = Date.now();
  return {
    phase: getPhase(s, now),
    serverNow: now,
    startedAt: s.startedAt || null,
    endsAt: s.endsAt || null,
    questionSeconds: s.questionSeconds,
    sessionMinutes: s.sessionMinutes,
    limits: LIMITS,
    total: TOTAL,
    players: leaderboard().map((r, i) => ({ id: r.id, rank: i + 1, name: r.name, score: r.score, timeMs: r.timeMs, answered: r.answered })),
  };
};

app.get('/api/admin/state', requireAdmin, (req, res) => res.json(adminState()));

app.post('/api/admin/config', requireAdmin, (req, res) => {
  const s = getSettings();
  if (getPhase(s) === 'running')
    return res.status(409).json({ error: 'No se puede cambiar la configuración con el juego en curso.' });
  const qs = Number(req.body?.questionSeconds);
  const sm = Number(req.body?.sessionMinutes);
  const [qMin, qMax] = LIMITS.questionSeconds;
  const [mMin, mMax] = LIMITS.sessionMinutes;
  if (!Number.isInteger(qs) || qs < qMin || qs > qMax)
    return res.status(400).json({ error: `El tiempo por pregunta debe ser un entero entre ${qMin} y ${qMax} segundos.` });
  if (!Number.isInteger(sm) || sm < mMin || sm > mMax)
    return res.status(400).json({ error: `La duración total debe ser un entero entre ${mMin} y ${mMax} minutos.` });
  setSetting('questionSeconds', qs);
  setSetting('sessionMinutes', sm);
  res.json(adminState());
});

app.post('/api/admin/start', requireAdmin, (req, res) => {
  const s = getSettings();
  if (getPhase(s) !== 'waiting') return res.status(409).json({ error: 'El juego ya fue iniciado. Reinícialo primero.' });
  const now = Date.now();
  setSetting('startedAt', now);
  setSetting('endsAt', now + s.sessionMinutes * 60 * 1000);
  setSetting('stopped', 0);
  res.json(adminState());
});

app.post('/api/admin/stop', requireAdmin, (req, res) => {
  if (getPhase(getSettings()) !== 'running') return res.status(409).json({ error: 'El juego no está en curso.' });
  setSetting('stopped', 1);
  res.json(adminState());
});

app.post('/api/admin/reset', requireAdmin, (req, res) => {
  tx(() => {
    db.exec('DELETE FROM answers; DELETE FROM players; DELETE FROM sqlite_sequence WHERE name = \'players\';');
    for (const k of ['startedAt', 'endsAt', 'stopped']) setSetting(k, 0);
  });
  res.json(adminState());
});

app.delete('/api/admin/players/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM players WHERE id = ?').run(Number(req.params.id));
  res.json(adminState());
});

app.get('/api/admin/export.csv', requireAdmin, (req, res) => {
  const esc = (v) => {
    let t = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; // evita inyección de fórmulas en Excel
    return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const perQ = db.prepare('SELECT q_index, points FROM answers WHERE player_id = ?');
  const head = ['Puesto', 'Nombre', 'Puntos', 'Tiempo total (s)', 'Preguntas respondidas', ...QUESTIONS.map((q, i) => `P${i + 1} ${q.options[q.answer]}`)]; // columnas por pregunta (no por orden en que se vieron)
  const rows = leaderboard().map((r, i) => {
    const pts = Array(TOTAL).fill('');
    for (const a of perQ.all(r.id)) pts[a.q_index] = a.points;
    return [i + 1, r.name, r.score, (r.timeMs / 1000).toFixed(1).replace('.', ','), r.answered, ...pts];
  });
  // "sep=;" + BOM: Excel abre bien las columnas y los acentos sin importar la configuración regional
  const csv = '﻿sep=;\r\n' + [head, ...rows].map((r) => r.map(esc).join(';')).join('\r\n') + '\r\n';
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="resultados.csv"' });
  res.send(csv);
});

// ---- Páginas estáticas ----
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.use('/api', (req, res) => res.status(404).json({ error: 'No encontrado.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor.' });
});

app.listen(PORT, HOST, () => {
  console.log('\n🎄 Adivina el personaje');
  console.log(`   Jugadores : http://localhost:${PORT}/`);
  console.log(`   Pantalla  : http://localhost:${PORT}/pantalla`);
  console.log(`   Admin     : http://localhost:${PORT}/admin`);
  for (const u of lanUrls()) console.log(`   En la red : ${u}/`);
  if (!process.env.ADMIN_PASSWORD)
    console.log('\n   ⚠  Usando la contraseña de admin por defecto ("admin123"). Define ADMIN_PASSWORD para cambiarla.');
  console.log();
});
