// Gentle weather over the home screen's picture, to go with the season (src/theme.js). Every particle's place follows from
// the time alone, so nothing piles up, and it only runs while the picture is really on screen.
// The Google TV app draws the same things in ui/SeasonMotion.kt.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const TAU = Math.PI * 2;

/** A fixed set of random numbers per particle. */
const seeds = (n) => Array.from({ length: n }, () => Array.from({ length: 6 }, Math.random));
/** Falls from just above the top to just below the bottom, swaying, then starts again. */
const fall = (p, t, w, h, speed, sway) => {
  const y = ((p[1] + (t * speed * (0.6 + p[2] * 0.8)) / h) % 1.1) - 0.05;
  return [((p[0] + (t * speed * 0.18) / w) % 1.06) * w - 0.03 * w + Math.sin(t * (0.4 + p[3] * 0.5) + p[4] * TAU) * sway, y * h];
};

function snow(g, p, t, w, h) {
  const [x, y] = fall(p, t, w, h, 26, 18);
  g.globalAlpha = 0.35 + p[5] * 0.5;
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(x, y, 1.1 + p[2] * 2.2, 0, TAU); g.fill();
}

/** A petal or leaf that turns over as it comes down. */
function drift(colors, size, speed) {
  return (g, p, t, w, h) => {
    const [x, y] = fall(p, t, w, h, speed, 38);
    g.save();
    g.translate(x, y);
    g.rotate(p[4] * TAU + t * (p[3] - 0.5) * 1.6);
    g.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(t * (0.7 + p[5]) + p[2] * TAU)));
    g.globalAlpha = 0.85;
    g.fillStyle = colors[Math.floor(p[5] * colors.length)];
    const s = size * (0.7 + p[2] * 0.6);
    g.beginPath(); g.moveTo(-s, 0); g.quadraticCurveTo(0, -s * 0.95, s, 0); g.quadraticCurveTo(0, s * 0.95, -s, 0); g.fill();
    g.restore();
  };
}

function firefly(g, p, t, w, h) {
  const x = (p[0] + 0.05 * Math.sin(t * 0.13 * (1 + p[2]) + p[3] * TAU)) * w;
  const y = (0.3 + p[1] * 0.65 + 0.05 * Math.sin(t * 0.21 * (1 + p[4]) + p[5] * TAU)) * h;
  const glow = Math.max(0, Math.sin(t * (0.5 + p[4] * 0.5) + p[2] * TAU));
  g.fillStyle = '#ffe27a';
  g.globalAlpha = glow * 0.22; g.beginPath(); g.arc(x, y, 12, 0, TAU); g.fill();
  g.globalAlpha = glow * 0.95; g.beginPath(); g.arc(x, y, 2.8, 0, TAU); g.fill();
}

function bat(g, p, t, w, h) {
  const way = p[4] < 0.5 ? 1 : -1;
  const u = (p[0] + (t * (34 + p[2] * 30)) / w) % 1.2;
  const flap = Math.sin(t * (7 + p[3] * 3) + p[5] * TAU);
  const s = 9 + p[2] * 9;
  g.save();
  g.translate((way > 0 ? u - 0.1 : 1.1 - u) * w, (0.1 + p[1] * 0.5) * h + Math.sin(t * 0.9 + p[5] * TAU) * 22);
  g.globalAlpha = 0.9;
  g.fillStyle = '#0b0810'; g.strokeStyle = '#a58ac955'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, -s * 0.2);
  for (const k of [1, -1]) {
    g.moveTo(0, -s * 0.25);
    g.quadraticCurveTo(k * s * 0.7, -s * (0.55 + flap * 0.7), k * s * 1.6, -s * flap * 0.75);
    g.quadraticCurveTo(k * s * 1.05, s * (0.1 - flap * 0.3), k * s * 0.7, s * (0.32 - flap * 0.2));
    g.quadraticCurveTo(k * s * 0.35, s * 0.12, 0, s * 0.55);
  }
  g.fill(); g.stroke();
  g.beginPath(); g.ellipse(0, 0, s * 0.2, s * 0.42, 0, 0, TAU); g.fill();
  g.restore();
}

/** A small light that comes and goes in the upper part. */
function twinkle(g, p, t, w, h) {
  const on = Math.max(0, Math.sin(t * (0.6 + p[3] * 0.7) + p[4] * TAU));
  const s = (3 + p[2] * 4) * on;
  g.globalAlpha = on * 0.9;
  g.fillStyle = ['#ffd76a', '#ff8a7d', '#8fe0ae', '#a9d4ff'][Math.floor(p[5] * 4)];
  const x = p[0] * w;
  const y = (0.04 + p[1] * 0.5) * h;
  g.beginPath(); g.moveTo(x, y - s); g.quadraticCurveTo(x, y, x + s, y); g.quadraticCurveTo(x, y, x, y + s); g.quadraticCurveTo(x, y, x - s, y); g.quadraticCurveTo(x, y, x, y - s); g.fill();
}

// [how many on a full-size picture, how one is drawn]
const SCENES = {
  winter: [[70, snow]],
  spring: [[26, drift(['#ffd3e0', '#f7b3c9', '#f09ab8'], 6, 24)]],
  summer: [[26, firefly]],
  autumn: [[24, drift(['#e8813a', '#d2572b', '#f0b04a', '#a8562a'], 8, 30)]],
  halloween: [[7, bat]],
  christmas: [[55, snow], [14, twinkle]],
};

let stop = () => {};

/** Starts the season's animation inside `host` (null stops it). */
export function seasonMotion(host, name) {
  stop();
  const scene = SCENES[name];
  if (!host || !scene || calm.matches) return;
  const canvas = document.createElement('canvas');
  canvas.className = 'motion';
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);
  const g = canvas.getContext('2d');
  let w = 0;
  let h = 0;
  let layers = [];
  let frame = 0;
  let last = 0;
  let seen = true;
  const size = () => {
    const k = Math.min(devicePixelRatio || 1, 1.5);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    g.setTransform(k, 0, 0, k, 0, 0);
    const share = Math.min(1, Math.max(0.35, (w * h) / 700_000)); // fewer on a phone
    layers = scene.map(([n, draw]) => [seeds(Math.round(n * share)), draw]);
  };
  const tick = (now) => {
    if (!canvas.isConnected) return stop(); // another page
    frame = requestAnimationFrame(tick);
    if (now - last < 30) return; // about 30 pictures a second is plenty for something this slow
    last = now;
    g.clearRect(0, 0, w, h);
    for (const [ps, draw] of layers) for (const p of ps) draw(g, p, now / 1000 + 100, w, h);
  };
  // Browsers pause this by themselves in a hidden tab; scrolled away or behind a playing video it pauses here.
  const video = document.querySelector('#video-layer');
  const update = () => { cancelAnimationFrame(frame); if (seen && video.hidden) frame = requestAnimationFrame(tick); };
  const onScreen = new IntersectionObserver(([e]) => { seen = e.isIntersecting; update(); });
  const onVideo = new MutationObserver(update);
  const onSize = new ResizeObserver(size);
  stop = () => { cancelAnimationFrame(frame); onScreen.disconnect(); onVideo.disconnect(); onSize.disconnect(); canvas.remove(); stop = () => {}; };
  size();
  onSize.observe(canvas);
  onVideo.observe(video, { attributeFilter: ['hidden'] });
  onScreen.observe(canvas);
}
