'use strict';
// Nieve cayendo en la franja bajo la cabecera. Los copos se desvanecen antes de llegar al final de la franja,
// justo donde empieza el contenido (el CSS reserva ese espacio con --snow-extra), así que nunca tapan textos ni botones.
(() => {
  const drip = document.querySelector('.drip');
  if (!drip) return;

  const canvas = document.createElement('canvas');
  canvas.className = 'snow';
  canvas.setAttribute('aria-hidden', 'true');
  drip.append(canvas);
  const ctx = canvas.getContext('2d');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const FADE_START = 0.4;  // a partir de este punto (fracción de la altura) empieza a desvanecerse
  const FADE_END = 0.86;   // totalmente invisible aquí (deja margen para el radio del copo), antes del borde inferior
  const rand = (a, b) => a + Math.random() * (b - a);

  let w = 0, h = 0, flakes = [];

  const makeFlake = (spread) => ({
    x: rand(0, w),
    y: spread ? rand(0, h * FADE_END) : rand(-10, -2),
    r: rand(1.2, 3.8),
    sway: rand(3, 12),
    freq: rand(0.6, 1.6),
    phase: rand(0, Math.PI * 2),
    alpha: rand(0.6, 1),
  });
  // Los copos grandes (más "cerca") caen más rápido. La velocidad es proporcional a la altura: tardan ~2–5 s en cruzar la franja.
  const speed = (f) => h * (0.1 + f.r * 0.1);

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const oldW = w;
    w = rect.width;
    h = rect.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const target = Math.max(32, Math.min(160, Math.round(w / 10)));
    if (oldW) flakes.forEach((f) => (f.x = (f.x / oldW) * w));
    while (flakes.length < target) flakes.push(makeFlake(true));
    flakes.length = Math.min(flakes.length, target);
    draw(0);
  }

  function draw(dt) {
    ctx.clearRect(0, 0, w, h);
    const t = performance.now() / 1000;
    for (const f of flakes) {
      f.y += speed(f) * dt;
      if (f.y > h * FADE_END) Object.assign(f, makeFlake(false));

      const p = f.y / h;
      const fade = p <= FADE_START ? 1 : Math.max(0, 1 - (p - FADE_START) / (FADE_END - FADE_START));
      if (fade <= 0) continue;
      const x = f.x + Math.sin(t * f.freq + f.phase) * f.sway;

      ctx.globalAlpha = f.alpha * fade;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  new ResizeObserver(resize).observe(canvas);
  resize();

  if (reduceMotion) return; // con "reducir movimiento" se deja un cuadro estático
  let last = performance.now();
  const loop = (now) => {
    draw(Math.min(0.05, (now - last) / 1000));
    last = now;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
})();
