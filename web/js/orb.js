const TAU = Math.PI * 2;

export function createOrb(canvas) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = canvas.width;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  ctx.scale(dpr, dpr);

  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.36;

  let state = 'idle';
  let smooth = 0;
  let level = 0;
  let phase = 0;

  const particles = Array.from({ length: 90 }, () => ({
    a: Math.random() * TAU,
    r: R * (1.05 + Math.random() * 0.5),
    s: 0.0015 + Math.random() * 0.004,
    size: 0.6 + Math.random() * 1.7,
  }));

  const COLORS = {
    idle: { main: '#1b8fa8', glow: 'rgba(27,143,168,0.30)' },
    listening: { main: '#35e6ff', glow: 'rgba(53,230,255,0.45)' },
    thinking: { main: '#2b7bff', glow: 'rgba(43,123,255,0.45)' },
    speaking: { main: '#5ff2ff', glow: 'rgba(95,242,255,0.5)' },
  };

  function draw() {
    const c = COLORS[state] || COLORS.idle;
    smooth += (level - smooth) * 0.18;
    const speed = state === 'thinking' ? 0.05 : state === 'listening' ? 0.028 : state === 'speaking' ? 0.035 : 0.008;
    phase += speed;

    ctx.clearRect(0, 0, size, size);

    // halo
    const halo = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.7);
    halo.addColorStop(0, c.glow);
    halo.addColorStop(0.55, 'rgba(10,30,45,0.12)');
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, size, size);

    // ticks
    const ticks = 96;
    for (let i = 0; i < ticks; i++) {
      const a = (i / ticks) * TAU + phase * 0.4;
      const wave = Math.sin(a * 6 + phase * 3) * 0.5 + 0.5;
      const len = 4 + wave * 6 + smooth * 22;
      const r1 = R * 1.16;
      const r2 = r1 + len;
      ctx.beginPath();
      ctx.strokeStyle = i % 8 === 0 ? c.main : 'rgba(53,230,255,0.22)';
      ctx.lineWidth = i % 8 === 0 ? 1.6 : 1;
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }

    // arcs
    for (let k = 0; k < 3; k++) {
      const rad = R * (0.82 + k * 0.1) + smooth * 6 * (k + 1) * 0.3;
      const start = phase * (1 + k * 0.5) + k * 2;
      const span = 1.1 + k * 0.3 + smooth * 0.7;
      ctx.beginPath();
      ctx.strokeStyle = k === 0 ? c.main : 'rgba(53,230,255,' + (0.5 - k * 0.13) + ')';
      ctx.lineWidth = k === 0 ? 2.4 : 1.4;
      ctx.arc(cx, cy, rad, start, start + span);
      ctx.stroke();
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(43,123,255,0.35)';
      ctx.lineWidth = 1.2;
      ctx.arc(cx, cy, rad, start + Math.PI, start + Math.PI + span * 0.7);
      ctx.stroke();
    }

    // waveform ring
    if (state !== 'idle') {
      ctx.beginPath();
      for (let i = 0; i <= 180; i++) {
        const a = (i / 180) * TAU;
        const amp = 4 + smooth * 26;
        const r = R * 0.72 + Math.sin(a * 9 + phase * 6) * amp * (0.4 + 0.6 * Math.sin(a * 3 + phase));
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = c.main;
      ctx.lineWidth = 1.4;
      ctx.shadowBlur = 18;
      ctx.shadowColor = c.main;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // core
    const coreR = R * 0.34 + smooth * 10;
    const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    core.addColorStop(0, 'rgba(234,252,255,0.95)');
    core.addColorStop(0.35, c.main);
    core.addColorStop(1, 'rgba(4,20,30,0.1)');
    ctx.beginPath();
    ctx.fillStyle = core;
    ctx.arc(cx, cy, coreR, 0, TAU);
    ctx.fill();

    // particles
    for (const p of particles) {
      p.a += p.s * (1 + smooth * 3);
      const x = cx + Math.cos(p.a) * p.r;
      const y = cy + Math.sin(p.a) * p.r;
      ctx.beginPath();
      ctx.fillStyle = 'rgba(53,230,255,' + (0.12 + smooth * 0.4) + ')';
      ctx.arc(x, y, p.size, 0, TAU);
      ctx.fill();
    }

    requestAnimationFrame(draw);
  }

  requestAnimationFrame(draw);

  return {
    setState(next) { state = next; },
    setLevel(v) { level = Math.max(0, Math.min(1, v)); },
  };
}
