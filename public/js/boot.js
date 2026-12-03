'use strict';
// Intro navideña (puertas que se abren y revelan el logo). Expone window.bootDone (Promise) que se resuelve
// cuando la intro termina; la app del jugador espera ese momento para su primera consulta al servidor,
// así el reloj de la primera pregunta nunca corre "detrás" de la intro.
//
// Cuándo se muestra:
//   · una vez por sesión del navegador (sessionStorage)
//   · en la página de jugadores: nunca a quien ya está registrado en este dispositivo (no se le debe quitar tiempo)
//   · nunca con "reducir movimiento" activado
//   · ?intro en la URL la fuerza (para probarla)
(() => {
  const KEY = 'boot-seen';
  const isPlayerPage = !!(document.currentScript && document.currentScript.dataset.player !== undefined);
  const force = new URLSearchParams(location.search).has('intro');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const safe = (fn) => { try { return fn(); } catch (e) { return null; } };
  const seen = safe(() => sessionStorage.getItem(KEY));
  const registered = isPlayerPage && safe(() => localStorage.getItem('registered'));

  if (!force && (reduce || seen || registered)) {
    window.bootDone = Promise.resolve();
    return;
  }
  safe(() => sessionStorage.setItem(KEY, '1'));

  const rand = (a, b) => a + Math.random() * (b - a);

  // Luces: colores navideños que parpadean
  const COLORS = ['#ffd23f', '#3fe06a', '#4db8ff', '#ff6b6b', '#fff'];
  const lights = () =>
    Array.from({ length: 9 }, (_, i) =>
      `<i style="left:${6 + i * 10.5}%;--c:${COLORS[i % COLORS.length]};--t:${(i * 0.17).toFixed(2)}s"></i>`).join('');

  // Destellos que salen del logo cuando se abren las puertas
  const SPARK_COLORS = ['#f5b82e', '#ffffff', '#e0402f', '#f5b82e', '#3aa655'];
  const sparks = Array.from({ length: 30 }, (_, i) => {
    const a = (i / 30) * Math.PI * 2 + rand(-0.15, 0.15);
    const r = rand(18, 42); // en vmin
    return `<i class="spark" style="--dx:${(Math.cos(a) * r).toFixed(1)}vmin;--dy:${(Math.sin(a) * r).toFixed(1)}vmin;` +
      `--s:${rand(10, 26).toFixed(0)}px;--c:${SPARK_COLORS[i % SPARK_COLORS.length]};--d:${(1.45 + rand(0, 0.35)).toFixed(2)}s"></i>`;
  }).join('');

  // Corona con moño
  const berries = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    return `<circle cx="${(100 + Math.cos(a) * 62).toFixed(1)}" cy="${(100 + Math.sin(a) * 62).toFixed(1)}" r="6.5" fill="#d62828"/>` +
           `<circle cx="${(98 + Math.cos(a) * 62).toFixed(1)}" cy="${(98 + Math.sin(a) * 62).toFixed(1)}" r="2" fill="#ff9b9b"/>`;
  }).join('');
  const wreath = `
    <svg class="wreath" viewBox="0 0 200 200" aria-hidden="true">
      <circle cx="100" cy="100" r="62" fill="none" stroke="#14591f" stroke-width="30"/>
      <circle cx="100" cy="100" r="62" fill="none" stroke="#2f9a3b" stroke-width="26" stroke-dasharray="9 5"/>
      <circle cx="100" cy="100" r="62" fill="none" stroke="#56c05a" stroke-width="14" stroke-dasharray="5 11" transform="rotate(20 100 100)"/>
      ${berries}
      <path d="M100,150 C70,128 54,164 84,172 Z" fill="#c1121f"/>
      <path d="M100,150 C130,128 146,164 116,172 Z" fill="#d62828"/>
      <path d="M96,166 L82,196 L94,190 L100,198 Z" fill="#a50e19"/>
      <path d="M104,166 L118,196 L106,190 L100,198 Z" fill="#b8121f"/>
      <circle cx="100" cy="156" r="9" fill="#e63946"/>
      <circle cx="97" cy="153" r="3" fill="#ff9b9b"/>
    </svg>`;

  const boot = document.createElement('div');
  boot.id = 'boot';
  boot.setAttribute('aria-hidden', 'true');
  boot.innerHTML = `
    <div class="glow"></div>
    <img class="logo" src="/assets/logo-sunarp.png" alt="">
    ${sparks}
    <div class="door l"><div class="wire">${lights()}</div><div class="panel up"></div><div class="panel down"></div><div class="knob"></div></div>
    <div class="door r"><div class="wire">${lights()}</div><div class="panel up"></div><div class="panel down"></div><div class="knob"></div></div>
    ${wreath}`;
  document.body.prepend(boot);

  let done;
  window.bootDone = new Promise((res) => (done = res));

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    boot.classList.add('out');
    done();
    setTimeout(() => boot.remove(), 700);
  };

  const timer = setTimeout(finish, 3100);
  const skip = () => { clearTimeout(timer); finish(); };
  boot.addEventListener('click', skip);
  addEventListener('keydown', skip, { once: true });
})();
