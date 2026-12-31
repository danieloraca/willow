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
  const horizon = compact ? 700 : 655;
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
  const sun = w * (compact ? 0.21 : 0.245);
  const sy = horizon - (dark ? (compact ? 116 : 145) : 101);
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
  // Roughen the silhouette between the hand-placed mountain peaks.
  function ridge(points, roughness) {
    const line = [];
    function part(x, y, u, v) {
      if (u - x < 2) {
        line.push([x, y]);
        return;
      }
      const a = (x + u) / 2,
        b = (y + v) / 2 + (random() - 0.5) * roughness * Math.pow(u - x, 0.68);
      part(x, y, a, b);
      part(a, b, u, v);
    }
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1],
        [u, v] = points[i];
      part(x * w, horizon - y, u * w, horizon - v);
    }
    line.push([w, horizon - points.at(-1)[1]]);
    return line;
  }
  function pine(x, y, size, color) {
    const width = size * (0.11 + random() * 0.095);
    shape(color, [
      [x - width * 0.065, y],
      [x, y - size],
      [x + width * 0.065, y],
    ]);
    for (const dir of [-1, 1]) {
      const p = [[x, y - size]];
      for (let t = 0.04; t < 0.94; t += 0.025 + random() * 0.05) {
        const length = width * (0.15 + t) * (0.5 + random() * 0.62);
        const branch = y - size * (1 - t);
        p.push(
          [x + dir * length * 0.27, branch - size * 0.04],
          [x + dir * length, branch + length * 0.38],
          [x + dir * length * 0.72, branch + length * 0.35],
          [x + dir * length * 0.95, branch + length * 0.58],
          [x + dir * length * 0.32, branch + length * 0.43],
        );
      }
      p.push([x, y - size * 0.12]);
      shape(color, p);
    }
  }
  function layer(points, top, bottom, trees = 0) {
    const line = ridge(points, trees ? 0.65 : 1.6);
    const color = gradient(horizon - 150, horizon, [top, bottom]);
    shape(color, [[0, horizon], ...line, [w, horizon]]);
    if (trees)
      for (const [x, y] of line) {
        if (y < horizon - 3) pine(x, y + 2, trees * (0.27 + random() * 0.8), color);
      }
  }
  layer(
    [
      [0, 137],
      [0.09, 89],
      [0.15, 113],
      [0.24, 75],
      [0.33, 99],
      [0.41, 65],
      [0.49, 73],
      [0.54, 56],
      [0.64, 85],
      [0.69, 78],
      [0.79, 126],
      [0.86, 99],
      [0.95, 179],
      [1, 161],
    ],
    dark ? '#456479' : '#cabfa6',
    dark ? '#709996' : '#f5d7ac',
  );
  layer(
    [
      [0, 179],
      [0.07, 151],
      [0.17, 85],
      [0.35, 56],
      [0.43, 35],
      [0.54, 49],
      [0.6, 38],
      [0.7, 71],
      [0.77, 92],
      [0.81, 80],
      [0.91, 135],
      [1, 118],
    ],
    dark ? '#304e66' : '#92ada0',
    dark ? '#568189' : '#e1d6af',
  );
  layer(
    [
      [0, 152],
      [0.12, 90],
      [0.21, 71],
      [0.29, 34],
      [0.41, 23],
      [0.5, 6],
      [0.61, 31],
      [0.67, 24],
      [0.84, 89],
      [1, 158],
    ],
    dark ? '#223e54' : '#65978b',
    dark ? '#3e6a71' : '#bbccad',
    6,
  );
  layer(
    [
      [0, 111],
      [0.12, 79],
      [0.24, 28],
      [0.33, 22],
      [0.45, 0],
      [0.58, 0],
      [0.7, 28],
      [0.81, 44],
      [0.93, 92],
      [1, 108],
    ],
    dark ? '#162f43' : '#47796f',
    dark ? '#285559' : '#87af9c',
    12,
  );
  layer(
    [
      [0, 95],
      [0.07, 62],
      [0.17, 40],
      [0.24, 16],
      [0.34, 0],
      [0.65, 0],
      [0.78, 14],
      [0.88, 37],
      [1, 81],
    ],
    dark ? '#0d2231' : '#27564f',
    dark ? '#173c42' : '#53877b',
    24,
  );

  // Reflected hills are broken into slivers by the water.
  const lake = dark ? ['#55848c', '#235068', '#0e263a'] : ['#fae4bf', '#a1bfb0', '#417e77'];
  ctx.fillStyle = gradient(horizon, h, lake);
  ctx.fillRect(0, horizon, w, h - horizon);
  ctx.save();
  ctx.resetTransform();
  for (let i = 0; i < canvas.height - horizon * unit; i++) {
    const d = i / unit;
    ctx.globalAlpha = 0.53 * Math.exp(-d / 86);
    ctx.drawImage(
      canvas,
      0,
      Math.floor(horizon * unit - i * 1.25) - 1,
      canvas.width,
      1,
      (random() - 0.5) * unit * (3 + d * 0.3),
      Math.floor(horizon * unit) + i,
      canvas.width,
      1,
    );
  }
  ctx.restore();
  const glint = dark ? '#a4dce92e' : '#ffefc444';
  const shadow = dark ? '#091f343d' : '#42716f22';
  for (let i = 0; i < w * 1.5; i++) {
    const d = random() ** 1.45;
    ellipse(
      random() < 0.56 ? glint : shadow,
      random() * w,
      horizon + d * (h - horizon),
      random() * (3 + d * 30),
      0.25 + random() * 0.65,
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

  function shore(right, reach, base, height, color) {
    ctx.save();
    if (right) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    const length = w * reach;
    const line = [];
    for (let x = 0; x < length; x += 2) {
      const t = 1 - x / length;
      const y = base - height * t ** 1.6 * 0.45 - random() * 4;
      line.push([x, y]);
      if (random() < 0.29) pine(x, y + 4, (0.05 + t) * height * (0.12 + random() * 0.6), color);
    }
    shape(color, [[0, base + height * 0.14], ...line, [length, base]]);
    for (let i = 0; i < 95; i++) {
      const x = random() * length;
      ellipse(
        color + '82',
        x,
        base + height * 0.26 * random() * (1 - x / length),
        random() * 23,
        random() * 1.6,
      );
    }
    ctx.restore();
  }
  shore(false, 0.216, horizon + 40, 121, dark ? '#0e2a33' : '#2a6057');
  shore(true, 0.302, horizon + 26, 99, dark ? '#102e38' : '#33685e');
  shore(true, 0.188, horizon + 102, 195, dark ? '#0a202a' : '#194d46');
  shore(false, 0.148, horizon + 134, 193, dark ? '#0b222c' : '#164e47');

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
    ctx.translate(x * w, horizon - y - (compact ? 0 : 42));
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
  // Near banks and tall framing trees.
  for (const right of [false, true]) {
    ctx.save();
    if (right) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    const ink = dark ? '#06141d' : right ? '#123d38' : '#103e38';
    const span = w * (right ? 0.32 : 0.39);
    shape(ink, [
      [0, 736],
      [span * 0.3, 813],
      [span * 0.68, 866],
      [span, 900],
      [0, 900],
    ]);
    for (let i = 0; i < 110; i++) {
      const t = random(),
        x = t * span,
        y = 756 + 148 * t ** 0.68;
      ellipse(ink, x, y, 4 + random() * 22, 4 + random() * 12);
      for (let j = 0; j < 6; j++) {
        const lean = random() * 22 - 11;
        shape(ink, [
          [x - 2, y],
          [x + lean, y - (12 + random() * 46) * (1 - t)],
          [x + 2, y],
        ]);
      }
    }
    const trees = right
      ? [
          [0.012, 321],
          [0.058, 268],
          [0.102, 159],
          [0.145, 111],
          [0.19, 62],
        ]
      : [
          [0, 331],
          [0.046, 258],
          [0.084, 188],
          [0.124, 136],
          [0.175, 91],
          [0.222, 58],
        ];
    for (const [t, size] of trees) pine(t * w, 797 + 395 * t, size * (compact ? 0.65 : 1), ink);
    ctx.restore();
  }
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
