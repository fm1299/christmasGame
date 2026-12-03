'use strict';
(() => {
  const app = document.getElementById('app');
  // Cada pregunta usa un tema de color distinto (rotan en este orden). Los colores están definidos en style.css
  const THEMES = ['red', 'green', 'navy'];
  const setTheme = (name) => { document.body.dataset.theme = name; };
  const MEDALS = ['🥇', '🥈', '🥉'];

  let state = null;
  let clockOffset = 0; // hora del servidor − hora local
  let timerId = null;
  let pollId = null;
  let busy = false;

  // ───────── helpers ─────────
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) n.append(kid);
    return n;
  };

  async function api(url, body) {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Error de conexión'), { status: res.status, data });
    return data;
  }

  const mmss = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

  const stopTimers = () => {
    clearInterval(timerId);
    clearInterval(pollId);
    timerId = pollId = null;
  };

  function setState(s) {
    state = s;
    if (s.player) { try { localStorage.setItem('registered', '1'); } catch (e) { /* modo privado */ } }
    clockOffset = s.serverNow - Date.now();
    render();
  }

  async function refresh() {
    try {
      setState(await api('/api/me'));
    } catch (e) {
      /* sin red: se reintenta en el siguiente ciclo */
    }
  }

  const poll = (ms = 2500) => {
    clearInterval(pollId);
    pollId = setInterval(refresh, ms);
  };

  // ───────── vistas ─────────
  function render() {
    stopTimers();
    app.replaceChildren();
    setTheme('red'); // registro, espera y resultados usan el rojo de la marca; viewQuestion cambia el tema por pregunta
    if (!state.player) {
      return state.phase === 'finished' ? viewClosed() : viewRegister();
    }
    if (state.phase === 'waiting') return viewLobby();
    if (state.phase === 'finished') return viewResults();
    if (state.question) return viewQuestion();
    return viewDone();
  }

  function viewRegister() {
    const err = el('div', { class: 'error' });
    const input = el('input', {
      type: 'text', id: 'name', maxlength: '40', autocomplete: 'off', autocapitalize: 'words',
      placeholder: 'Nombre y apellido',
    });
    const btn = el('button', { class: 'btn block', type: 'submit', text: '¡Comenzar!' });

    // Si el juego ya está en curso, avisar cuánto tiempo queda para participar
    let late = null;
    if (state.phase === 'running' && state.endsAt) {
      const left = state.endsAt - (Date.now() + clockOffset);
      const needed = state.total * state.questionSeconds * 1000;
      late = el('p', { class: 'sub', style: 'color:#b01520;font-weight:700' },
        `El juego ya está en curso: quedan ${mmss(left)} para participar.` +
          (left < needed ? ' Es posible que no alcances a responder todas las preguntas.' : ''));
    }
    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = '';
          btn.disabled = true;
          try {
            setState(await api('/api/register', { name: input.value }));
          } catch (ex) {
            err.textContent = ex.message;
            btn.disabled = false;
          }
        },
      },
      el('label', { for: 'name', text: 'Tu nombre' }),
      input,
      btn,
      err
    );
    app.append(
      el('div', { class: 'center-wrap card' },
        el('h2', { text: '¿Listo para jugar? 🎄' }),
        el('p', { class: 'sub', text: `Adivina ${state.total} personajes navideños. Mientras más rápido respondas, más puntos ganas (hasta ${state.pointsPerQuestion} por pregunta). Solo puedes jugar una vez.` }),
        late,
        form
      )
    );
    input.focus();
  }

  function viewClosed() {
    app.append(
      el('div', { class: 'state' },
        el('img', { class: 'big-candy', src: '/assets/caramelo.png', alt: '' }),
        el('h2', { text: 'El juego ya terminó' }),
        el('p', { text: '¡Gracias por tu interés! Mira la pantalla principal para ver a los ganadores.' })
      )
    );
    poll(5000);
  }

  function viewLobby() {
    app.append(
      el('div', { class: 'state' },
        el('img', { class: 'big-candy', src: '/assets/caramelo.png', alt: '' }),
        el('h2', { text: `¡Hola, ${state.player.name}!` }),
        el('p', { text: 'Ya estás registrado. El juego comenzará en cuanto el administrador lo inicie…' }),
        el('p', { text: `${state.total} preguntas · ${state.questionSeconds} segundos cada una` })
      )
    );
    poll(1500);
  }

  function viewDone() {
    const left = el('div', { class: 'score-badge' });
    app.append(
      el('div', { class: 'state' },
        el('div', { style: 'font-size:4rem', text: '🎁' }),
        el('h2', { text: '¡Terminaste!' }),
        el('p', { text: 'Tus respuestas quedaron registradas. Los resultados se mostrarán cuando termine el tiempo del juego para todos.' }),
        el('p', { text: 'Resultados en:' }),
        left
      )
    );
    const tick = () => { left.textContent = mmss(state.endsAt - (Date.now() + clockOffset)); };
    tick();
    timerId = setInterval(tick, 500);
    poll(2500);
  }

  function viewResults() {
    const p = state.player;
    const podium = el('div', { class: 'podium' });
    for (let i = 0; i < 3; i++) {
      const r = state.top3[i];
      podium.append(
        el('div', { class: `place p${i + 1}${r ? '' : ' empty'}` },
          el('div', { class: 'who' },
            el('div', { class: 'medal', text: MEDALS[i] }),
            el('div', { class: 'name', text: r ? r.name : '—' }),
            el('div', { class: 'pts', text: r ? `${r.score} pts` : '' })
          ),
          el('div', { class: 'block', text: String(i + 1) })
        )
      );
    }
    app.append(
      el('div', { class: 'state' },
        el('h2', { text: '🏆 ¡Resultados finales!' }),
        podium,
        el('p', { text: `Tu puntaje:` }),
        el('div', { class: 'score-badge', text: `${p.score} pts · puesto ${state.rank} de ${state.totalPlayers}` }),
        el('p', { text: '¡Gracias por participar y felices fiestas! 🎄' })
      )
    );
    // Si el admin reinicia el juego, este teléfono vuelve solo al registro.
    // (Solo se vuelve a dibujar si algo cambió, para no repetir la animación del podio.)
    pollId = setInterval(async () => {
      try {
        const s = await api('/api/me');
        if (!s.player || s.phase !== 'finished') setState(s);
      } catch (e) { /* sin red: reintenta */ }
    }, 5000);
  }

  function viewQuestion() {
    const q = state.question;
    setTheme(THEMES[q.index % THEMES.length]);
    const limitMs = q.limitMs;
    const deadline = performance.now() + q.remainingMs;
    const endsAtLocal = state.endsAt ? state.endsAt - clockOffset : Infinity;
    let answered = false;

    const barFill = el('i');
    const bar = el('div', { class: 'timer', role: 'timer' }, barFill);
    const ptsChip = el('span', { class: 'chip' });
    const secChip = el('span', { class: 'chip' });
    const feedback = el('div', { class: 'feedback' });

    const buttons = q.options.map((text, i) =>
      el('button', { class: 'option', type: 'button', onclick: () => submit(i) }, text)
    );

    app.append(
      el('div', { class: 'q-head' },
        el('div', {},
          el('h2', { text: '¿QUIÉN SOY?' }),
          el('p', { class: 'clue', text: q.clue })
        ),
        el('div', { class: 'chips' },
          el('span', { class: 'chip', text: `Pregunta ${q.index + 1}/${state.total}` }),
          ptsChip,
          secChip
        )
      ),
      bar,
      el('div', { class: 'emoji-pill', 'aria-label': 'Pistas en emojis' }, q.emojis.map((e) => el('span', { text: e }))),
      el('div', { class: 'options' }, buttons),
      feedback
    );

    const remaining = () => Math.max(0, deadline - performance.now());
    const potential = () => Math.max(1, Math.ceil(state.pointsPerQuestion * (remaining() / limitMs)));

    function paint() {
      const rem = remaining();
      const frac = rem / limitMs;
      barFill.style.width = `${frac * 100}%`;
      bar.classList.toggle('warn', frac <= 0.5 && frac > 0.25);
      bar.classList.toggle('danger', frac <= 0.25);
      secChip.textContent = `⏱ ${Math.ceil(rem / 1000)} s`;
      ptsChip.textContent = `Vale ${potential()} pts`;
      if (!answered && (rem <= 0 || Date.now() + clockOffset >= endsAtLocal)) submit(null);
    }

    async function submit(option) {
      if (answered || busy) return;
      answered = busy = true;
      clearInterval(timerId);
      buttons.forEach((b) => (b.disabled = true));
      try {
        const r = await api('/api/answer', { q: q.index, option });
        buttons.forEach((b, i) => {
          if (i === r.correctIndex) b.classList.add('right');
          else if (i === option) b.classList.add('wrong', 'picked');
          else b.classList.add('dim');
        });
        feedback.replaceChildren(
          el('span', { text: r.correct ? '¡Correcto! 🎉' : r.timedOut && option === null ? '⏰ ¡Se acabó el tiempo!' : 'Respuesta incorrecta' })
        );
        busy = false;
        setTimeout(refresh, 2200);
      } catch (e) {
        busy = false;
        // La pregunta ya no está activa (terminó el juego, otra pestaña respondió, etc.)
        if (e.data?.state) setState(e.data.state);
        else setTimeout(refresh, 1500);
      }
    }

    paint();
    timerId = setInterval(paint, 100);
  }

  // ───────── inicio ─────────
  // Si hay intro, la primera consulta espera a que termine (así el reloj de la pregunta no corre detrás de ella)
  (window.bootDone || Promise.resolve()).then(refresh);
})();
