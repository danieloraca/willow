// A seeded illustration. Draw once per viewport size without an animation loop.
const appearance = window.matchMedia('(prefers-color-scheme: dark)');
const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d', { alpha: false });
function paint() {
  const dark = appearance.matches;
  let seed = 480;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const scale = Math.min(devicePixelRatio, 2, 2200 / innerWidth, 2100 / innerHeight);
  canvas.width = Math.round(innerWidth * scale);
  canvas.height = Math.round(innerHeight * scale);
  const h = 900,
    w = (h * canvas.width) / canvas.height,
    unit = canvas.height / h;
  const compact = w < 820;
  const horizon = compact ? 622 : 575;
  ctx.scale(unit, unit);
  function gradient(y, end, colors) {
    const g = ctx.createLinearGradient(0, y, 0, end);
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  }
  function shape(color, points) {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
  }
  function ellipse(color, x, y, a, b) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, a, b, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const sky = dark
    ? ['#091525', '#132d43', '#235066', '#699798']
    : ['#eff3e9', '#faf8eb', '#fff6df', '#f8d8ae'];
  ctx.fillStyle = gradient(0, horizon, sky);
  ctx.fillRect(0, 0, w, h);
  if (dark) {
    // Keep the terrain identical when switching between day and night.
    const terrainSeed = seed;
    for (let i = 0; i < w * 0.24; i++) {
      const x = random() * w;
      const y = random() * horizon * 0.8;
      const size = 0.4 + random() ** 5 * 1.2;
      ctx.globalAlpha = (0.35 + random() * 0.65) * (1 - y / horizon);
      ellipse('#e3f5ff', x, y, size, size);
      if (size > 1.45) ellipse('#aeebff38', x, y, size * 2.4, size * 2.4);
    }
    ctx.globalAlpha = 1;
    seed = terrainSeed;
  }
  const sun = w * 0.89;
  const sy = horizon - (compact ? 102 : 128);
  const glow = ctx.createRadialGradient(sun, sy, 5, sun, sy, 210);
  glow.addColorStop(0, dark ? '#b6ebff6b' : '#ffdb8caa');
  glow.addColorStop(1, dark ? '#aedaff00' : '#ffda9200');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, horizon);
  const radius = (compact ? 27 : 40) * (dark ? 0.8 : 1);
  ellipse(dark ? '#e1f7f5' : '#fffce0', sun, sy, radius, radius);

  // Wisps of horizontal cloud.
  for (let i = 0; i < 48; i++) {
    const x = random() * w,
      y = horizon - 80 - random() * 260;
    for (let j = 0; j < 14; j++) {
      ellipse(
        dark ? '#c4e3ff0a' : '#fffdf516',
        x + random() * 150 - 75,
        y + random() * 9,
        random() * 76,
        0.3 + random() * 2,
      );
    }
  }
  // Low, wooded banks leave an opening for the light across the pond.
  function bank(y, height, color) {
    const edge = [];
    for (let x = 0; x < w + 10; x += 6) {
      const t = x / w;
      const slope = 0.65 + 0.26 * Math.sin(t * 16 + y) + 0.12 * Math.sin(t * 36);
      const top = y - height * slope * (0.18 + Math.abs(t - 0.7) * 1.8);
      edge.push([x, top]);
      const r = (0.22 + random() * 0.78) * height * 0.19;
      ellipse(color, x, top, r, r * 0.83);
      for (let i = 0; i < 9; i++) {
        const angle = Math.PI * random();
        ellipse(color, x + r * Math.cos(angle), top - r * 0.8 * Math.sin(angle), 3, random() * 5);
      }
    }
    shape(color, [[0, horizon], ...edge, [w, horizon]]);
  }
  bank(horizon - 28, 124, dark ? '#35536a' : '#b2bc9e');
  bank(horizon - 13, 88, dark ? '#254658' : '#7ba18a');
  bank(horizon - 3, 52, dark ? '#163442' : '#497c6c');
  ctx.fillStyle = gradient(
    horizon - 70,
    horizon,
    dark ? ['#70acb000', '#70acb062'] : ['#ffedbb00', '#ffedbbac'],
  );
  ctx.fillRect(0, horizon - 70, w, 70);

  // Sample strips above each waterline, compressing the reflections and
  // breaking them up with horizontal ripples as they fade into the pond.
  function reflection(waterline, left, right, compression) {
    ctx.save();
    ctx.resetTransform();
    const start = Math.floor(left * canvas.width);
    const width = Math.ceil((right - left) * canvas.width);
    const surface = Math.floor(waterline * unit);
    for (let i = 0; i < canvas.height - surface; i++) {
      const d = i / unit;
      const ripple = (random() - 0.5) * (3 + d * 0.3);
      ctx.globalAlpha = 0.58 * Math.exp(-d / 103);
      ctx.drawImage(
        canvas,
        start,
        surface - 1 - Math.floor(i * compression),
        width,
        1,
        start + ripple * unit,
        surface + i,
        width,
        1,
      );
    }
    ctx.restore();
  }
  const pond = dark ? ['#55848c', '#235068', '#0e263a'] : ['#ffedc7', '#97c3af', '#367871'];
  ctx.fillStyle = gradient(horizon, h, pond);
  ctx.fillRect(0, horizon, w, h - horizon);
  reflection(horizon, 0, 1, 1.25);
  const glint = dark ? '#a4dce92e' : '#ffefc444';
  const shadow = dark ? '#091f343d' : '#42716f22';
  for (let i = 0; i < w * 1.5; i++) {
    const d = random() ** 1.45;
    ellipse(
      random() < 0.56 ? glint : shadow,
      random() * w,
      horizon + d * (h - horizon),
      random() * (3 + d * 30),
      0.18 + random() * 0.52,
    );
  }
  for (let i = 0; i < 165; i++) {
    const d = random() ** 1.7;
    ellipse(
      dark ? '#cefcff82' : '#fff6cd9c',
      sun + (random() - 0.5) * (62 + d * 130),
      horizon + 170 * d,
      random() * (19 - d * 9),
      random() * 0.9,
    );
  }

  // A handful of swifts.
  ctx.strokeStyle = dark ? '#0c2435' : '#415c51';
  for (const [x, y, s] of [
    [0.724, 159, 8],
    [0.75, 178, 6],
    [0.768, 153, 10],
    [0.797, 182, 7],
    [0.821, 166, 5],
  ]) {
    ctx.save();
    ctx.translate((x + 0.088) * w, horizon - y - (compact ? 260 : 82));
    ctx.rotate((random() - 0.5) * 0.9);
    ctx.scale(compact ? 0.64 : 1, compact ? 0.64 : 1);
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.moveTo(-s, -s * 0.48);
    ctx.quadraticCurveTo(-s * 0.4, -s * 0.5, 0, 0);
    ctx.quadraticCurveTo(s * 0.3, -s * 0.54, s, -s * 0.52);
    ctx.stroke();
    ctx.restore();
  }

  // A notched pad and a few petals on the surface of the pond.
  function lily(x, y, r, bloom) {
    const pad = dark ? '#1e4949' : '#48816a';
    ellipse(shadow, x, y + 3, r * 1.2, r * 0.24);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.ellipse(x, y, r, r * 0.22, 0, 0.88, Math.PI * 2 + 0.36);
    ctx.closePath();
    ctx.fillStyle = pad;
    ctx.fill();
    ctx.strokeStyle = dark ? '#87b4a486' : '#dee692b0';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    if (!bloom) return;
    for (let i = -3; i <= 3; i++) {
      ctx.save();
      ctx.translate(x, y - 2);
      ctx.rotate(i * 0.43);
      ellipse(dark ? '#c2d7df' : '#fff9e9', 0, -r * 0.24, r * 0.105, r * 0.28);
      ctx.restore();
    }
    ellipse('#e7b553', x, y - r * 0.16, r * 0.15, r * 0.08);
  }
  for (const [center, depth, size] of [
    [0.53, 0.36, 13],
    [0.81, 0.44, 16],
    [0.69, 0.73, 31],
    [0.37, 0.87, 37],
  ]) {
    const r = size * (compact ? 0.62 : 1);
    const x = center * w,
      y = horizon + depth * (h - horizon);
    for (let i = 0; i < 10; i++) {
      lily(x + (random() - 0.5) * r * 9, y + (random() - 0.5) * r * 2, r * (0.2 + random() * 0.6));
    }
    lily(x, y, r, size > 15);
  }

  // The same tree on both screens, with the fork closer to the edge in portrait.
  const bark = dark ? '#0a1b23' : '#2c4438';
  const shade = dark ? '#07151e' : '#1b3630';
  const light = dark ? '#244249' : '#787548';
  const leaves = dark
    ? ['#0a2129', '#0d3036', '#194442', '#28605a', '#43816f', '#7baa86']
    : ['#173f36', '#235641', '#3b7049', '#689344', '#97b74f', '#c4d66c'];
  function path(color, d) {
    ctx.fillStyle = color;
    ctx.fill(new Path2D(d));
  }
  function stroke(color, width, d) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(new Path2D(d));
  }
  function frond(x, y, length, tone) {
    const bend = 15 + random() * 62;
    const drift = random() * 38 - 24;
    const strand = new Path2D();
    const blades = new Path2D();
    strand.moveTo(x, y);
    let side = 1;
    for (let d = 0; d < length; d += 4 + random() * 5) {
      const t = d / length;
      const u = x + bend * (1 - Math.exp(-t * 7)) + drift * t + 3 * Math.sin(t * 9);
      const v = y + d;
      strand.lineTo(u, v);
      const a = side * (3 + random() * 14) * (1 - t * 0.55);
      const b = (12 + random() * 22) * (1 - t * 0.32);
      blades.moveTo(u, v);
      blades.quadraticCurveTo(u + a * 0.9, v + b * 0.2, u + a, v + b);
      blades.quadraticCurveTo(u + a * 0.26, v + b * 0.45, u, v);
      side = -side;
    }
    ctx.strokeStyle = leaves[tone];
    ctx.lineWidth = 1.2;
    ctx.stroke(strand);
    ctx.fillStyle = leaves[tone];
    ctx.fill(blades);
  }
  // Clumps of trailing branches, with shorter sunlit sprays in front.
  function curtain(x, y, span, drop, tone) {
    for (let layer = 0; layer < 3; layer++) {
      for (let u = -1; u < 1; u += 7 / span) {
        const start = y + u * u * span * 0.35;
        const length = drop * (1 - u * u * 0.45) * (0.57 + random() * 0.46);
        const color = tone + layer + Math.floor(random() * 2);
        frond(x + u * span, start, length * (1 - layer * 0.22), color);
      }
    }
  }
  ctx.save();
  ctx.scale(w / (compact ? 1940 : 1600), 1);
  // Far side of the crown, behind the boughs.
  curtain(-5, -28, 181, 621, 0);
  curtain(206, -50, 155, 517, 0);
  curtain(358, 99, 109, compact ? 316 : 413, 1);
  curtain(528, 42, 85, compact ? 115 : 254, 1);
  curtain(892, -90, 232, 210, 1);

  // Twisting trunk, exposed roots and broad, tapering limbs.
  ctx.save();
  if (compact) ctx.transform(1.25, 0, 0, 1, -43, 0);
  const trunk = new Path2D(`M-80 755 Q89 719 99 615 C116 486 234 422 169 301
    Q138 237 48 204 L-60 147 L-50 87 Q73 137 152 191
    C120 86 226 51 186 -60 L292 -60 Q214 55 226 184
    Q278 146 347 109 Q443 57 468 -45 L533 -47
    Q511 35 444 98 C626 13 765 60 917 -19 L1074 -40
    C971 54 857 66 740 70 Q643 74 574 128
    Q651 46 759 49 C587 45 467 115 382 180
    C248 281 336 346 213 503 Q145 625 205 684
    Q241 712 339 723 Q290 744 195 720 Q240 746 256 755 Z`);
  ctx.fillStyle = bark;
  ctx.fill(trunk);
  path(
    bark,
    `M207 452 C314 275 392 335 465 211 Q502 152 555 154
    Q508 162 475 237 C431 337 307 348 243 467 Z`,
  );
  path(
    shade,
    `M-5 733 C150 701 83 563 175 462 Q279 352 176 265
    Q111 211 -20 137 Q179 199 218 321 Q196 269 198 222
    C267 329 243 412 178 517 Q121 618 149 710 Z`,
  );
  path(
    light,
    `M216 698 C93 624 261 465 269 369 Q266 436 213 503
    Q145 625 205 684 L265 711 Z M256 332 C268 203 420 108 573 71
    C415 115 287 234 256 332 Z`,
  );
  ctx.save();
  ctx.clip(trunk);
  ctx.globalAlpha = 0.53;
  for (let i = 0; i < 23; i++) {
    const x = 62 + random() * 110;
    stroke(
      i % 4 ? shade : light,
      random() * 4,
      `M${x} 713
      C${x + 60} 623 ${x - 44} 609 ${x + 97} 423
      Q${x + 157} 333 ${x + 94} 212`,
    );
  }
  ctx.restore();
  path(shade, 'M0 710 Q65 695 118 643 Q116 699 236 712 L388 748 Q213 779 0 769Z');
  ctx.restore();
  // Foliage in front of the trunk. Leave the central sky clear for the wordmark.
  curtain(24, -72, 129, 520, 1);
  curtain(178, -67, 119, 284, 0);
  curtain(313, -67, 140, 267, 1);
  curtain(439, 148, 69, 290, 1);
  curtain(502, -75, 131, 231, 0);
  curtain(646, -48, 94, compact ? 153 : 249, 1);
  curtain(772, -68, 99, 166, 1);
  curtain(1005, -71, 124, 176, 1);
  curtain(1129, -52, 57, 206, 2);
  ctx.restore();

  // Grassy shallows and clusters of rushes at the water's edge.
  function reeds(x, y, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    for (let i = 0; i < 22; i++) {
      const u = random() * 40 - 20;
      const a = u * 3 + random() * 44 - 22;
      const b = -24 - random() * 105;
      path(
        color,
        `M${u} 0 Q${a * 0.38} ${b * 0.74} ${a} ${b}
        Q${a * 0.41} ${b * 0.81} ${u + 8} 0`,
      );
    }
    for (let i = 0; i < 3; i++) {
      const a = i * 23 - 31;
      const b = -107 - random() * 54;
      stroke(color, 2.6, `M0 0 Q${a * 0.48} -112 ${a} ${b - 39}`);
      ctx.save();
      ctx.translate(a * 0.89, b - 13);
      ctx.rotate(a / 155);
      ctx.fillStyle = dark ? '#0b1a22' : '#573d29';
      ctx.beginPath();
      ctx.roundRect(-5, -17, 10, 34, 5);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
  const grass = dark ? '#0c272c' : '#245743';
  path(grass, `M0 686 Q${w * 0.25} 710 ${w * 0.29} 751 Q${w * 0.21} 782 0 789Z`);
  for (let i = 0; i < 440; i++) {
    const t = random(),
      x = w * t * 0.284;
    const y = 696 + t * 52 + random() * 31 * (1 - t);
    const len = (1.2 - t) * (8 + random() * 51);
    shape(leaves[i % 4], [
      [x, y],
      [x + random() * 32 - 14, y - len],
      [x + 6, y],
    ]);
    ellipse(grass, x, 765 + (1 - t) * 37 * random() - 16 * t, random() * 24, random() * 1.6);
  }
  for (const [x, y, size] of [
    [0.02, 753, 0.75],
    [0.2, 742, 0.62],
    [0.96, 781, 0.93],
    [1, 789, 1.22],
    [0.07, 920, 0.94],
    [0.92, 941, 1.23],
    [1, 935, 1.49],
  ]) {
    reeds(x * w, y, size * (compact ? 0.68 : 1), y > 850 ? shade : grass);
  }
  reflection(781, 0, 0.24, 2);
  reflection(783, 0.925, 1, 2);

  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = (random() - 0.5) * 10;
    for (let j = 0; j < 3; j++) pixels.data[i + j] += v;
  }
  ctx.putImageData(pixels, 0, 0);
}
paint();
appearance.addEventListener('change', paint);
let scheduled;
window.addEventListener('resize', () => {
  clearTimeout(scheduled);
  scheduled = setTimeout(paint, 150);
});
