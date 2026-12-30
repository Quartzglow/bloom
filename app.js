/* «для тебя» — ASCII-роза, которая распускается и улетает по ветру.
   Telegram Mini App (Web App). Работает и просто в браузере.
   Отладка: ?t=4.2 — показать один кадр на секунде 4.2 цикла (0…15). */
(function () {
  'use strict';

  var stage = document.getElementById('stage');
  var canvas = document.getElementById('art');
  var ctx = canvas.getContext('2d', { alpha: false });
  var typedEl = document.getElementById('typed');
  var caretEl = document.getElementById('caret');
  var codeEl = document.getElementById('code');

  /* ---------- настройки сюжета ---------- */
  var CYCLE = 15.0;          // длина цикла, сек (как в видео)
  var RENDER_END = 10.6;     // до этой секунды роза цветёт, после — осыпается
  var WORD = 'для*тебя*';    // из каких символов «набраны» лепестки
  var TITLE = 'для тебя:';
  var LAYERS = [[3, 0.34], [4, 0.52], [5, 0.72], [5, 0.88], [6, 1.04]]; // [лепестков, длина]
  var WIDTH = [0.80, 0.74, 0.69, 0.65, 0.62]; // относительная ширина лепестка
  var COLS = 64;             // символов в строке сетки
  var ASPECT = 1.42;         // высота ячейки / ширина
  var LINE_H_U = 20.4;       // высота строки кода в единицах u

  /* ---------- палитра: от тёмно-малинового к белому ---------- */
  var STOPS = [
    [0.00, [36, 4, 20]],
    [0.15, [90, 8, 46]],
    [0.30, [170, 14, 82]],
    [0.45, [238, 28, 110]],
    [0.58, [255, 44, 128]],
    [0.70, [255, 86, 150]],
    [0.82, [255, 152, 192]],
    [0.90, [255, 222, 237]],
    [1.00, [255, 248, 252]]
  ];
  var PAL_N = 128;
  var PALETTE = new Array(PAL_N);
  (function () {
    for (var i = 0; i < PAL_N; i++) {
      var v = i / (PAL_N - 1), k = 0;
      while (k < STOPS.length - 2 && v > STOPS[k + 1][0]) k++;
      var a = STOPS[k], b = STOPS[k + 1];
      var t = Math.min(1, Math.max(0, (v - a[0]) / (b[0] - a[0])));
      var r = Math.round(a[1][0] + (b[1][0] - a[1][0]) * t);
      var g = Math.round(a[1][1] + (b[1][1] - a[1][1]) * t);
      var bl = Math.round(a[1][2] + (b[1][2] - a[1][2]) * t);
      PALETTE[i] = 'rgb(' + r + ',' + g + ',' + bl + ')';
    }
  })();

  /* ---------- геометрия сцены ---------- */
  var W = 450, H = 800, U = 1, DPR = 2;
  var CW = 7, CH = 10, ROWS = 82, ROWC = 40;
  var cx = 225, cy = 390, S = 245, FONT = '';
  var zbuf, cval, xs, ys, chars, cellNoise, N = 0;
  var glow = document.createElement('canvas');
  var gctx = glow.getContext('2d');

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function resize() {
    var r = stage.getBoundingClientRect();
    W = Math.max(200, r.width || 450);
    H = Math.max(300, r.height || 800);
    U = W / 450;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    CW = W / COLS;
    CH = CW * ASPECT;
    cx = W * 0.5;
    cy = H * 0.485;
    S = W * 0.40;
    ROWC = Math.round(cy / CH);
    ROWS = Math.ceil(H / CH) + 1;
    N = COLS * ROWS;
    zbuf = new Float32Array(N);
    cval = new Float32Array(N);
    var rng = mulberry32(777);
    cellNoise = new Float32Array(N);
    xs = new Float32Array(N);
    ys = new Float32Array(N);
    chars = new Array(N);
    for (var iy = 0; iy < ROWS; iy++) {
      for (var ix = 0; ix < COLS; ix++) {
        var idx = iy * COLS + ix;
        cellNoise[idx] = 0.84 + rng() * 0.30;
        xs[idx] = cx + (ix - (COLS >> 1)) * CW;
        ys[idx] = cy + (iy - ROWC) * CH;
        var m = ((ix - (COLS >> 1)) + (iy - ROWC) * 3) % WORD.length;
        if (m < 0) m += WORD.length;
        chars[idx] = WORD.charAt(m);
      }
    }
    glow.width = Math.max(2, Math.round(W / 4));
    glow.height = Math.max(2, Math.round(H / 4));
    var fontPx = CW * 1.70;
    FONT = '600 ' + fontPx.toFixed(2) + 'px ui-monospace, "SF Mono", Menlo, Consolas, "Cascadia Mono", "DejaVu Sans Mono", monospace';
    stage.style.setProperty('--u', U + 'px');
    snap = null;
  }

  /* ---------- состояние цветка в момент t ---------- */
  function flowerState(t) {
    var p = clamp((t - 0.18) / 2.05, 0, 1);
    var e = p * p * (3 - 2 * p);                       // плавное раскрытие бутона
    var grow = 0.42 + 0.58 * e;
    grow *= 1 + 0.012 * Math.sin(t * 1.6) * e;         // лёгкое «дыхание»
    return {
      e: e,
      grow: grow,
      rot: -0.35 + t * 0.45 + 0.18 * Math.sin(t * 0.72),
      bob: Math.sin(t * 1.25) * 1.6 * U
    };
  }

  /* ---------- роза: 5 колец лепестков, рисуем «сверху» (painter's algorithm) ---------- */
  var Lx = -0.46, Ly = 0.46, Lz = 0.76;   // направление на источник света
  var NU = 24, NV = 19;
  var PETALS = [];                         // 3+4+5+5+6 = 23 лепестка
  (function () {
    var offs = [0.55, 0.30, 0.98, 0.18, 0.52];
    for (var layer = 0; layer < LAYERS.length; layer++) {
      var k = LAYERS[layer][0], len = LAYERS[layer][1], wr = WIDTH[layer];
      for (var i = 0; i < k; i++) {
        var h1 = Math.sin((layer * 13 + i * 7 + 1) * 12.9898) * 43758.5453;
        h1 -= Math.floor(h1);
        var h2 = Math.sin((layer * 5 + i * 11 + 3) * 78.233) * 12543.123;
        h2 -= Math.floor(h2);
        PETALS.push({
          layer: layer, len: len * (0.94 + 0.11 * h1), wr: wr * (0.95 + 0.1 * h2),
          ang: 2 * Math.PI * (i + 0.5 * (layer % 2)) / k + offs[layer] + (h1 - 0.5) * 0.12,
          h: (h1 - 0.5) * 0.06, depth: 0, cosT: 0, sinT: 0
        });
      }
    }
  })();

  function computeFlower(st) {
    zbuf.fill(-1);
    var e = st.e, grow = st.grow, rot = st.rot;
    var sc = S * grow;
    var tw = 1 - e;
    var i, p;
    for (i = 0; i < PETALS.length; i++) {
      p = PETALS[i];
      var th0 = p.ang + tw * 0.5 * p.layer + rot;
      p.cosT = Math.cos(th0);
      p.sinT = Math.sin(th0);
      p.depth = p.sinT * (0.03 + 0.62 * p.len);
    }
    var order = PETALS.slice().sort(function (a, b) { return b.depth - a.depth; });
    for (var oi = 0; oi < order.length; oi++) {
      p = order[oi];
      var layer = p.layer, L = p.len, wr = p.wr;
      // лепестки раскрываются не все сразу: наружные отгибаются первыми, внутренние — позже
      var eL = clamp((e - layer * 0.095) / 0.62, 0, 1);
      eL = eL * eL * (3 - 2 * eL);
      var tiltOpen = 1.14 - layer * 0.19;              // наружные (0) — широко, внутренние — в чаше
      var curlOpen = 0.62 - layer * 0.085;             // у наружных кончики отгибаются вниз
      var tilt = 0.10 + (tiltOpen - 0.10) * eL;
      var curl = -0.34 * (1 - eL) + curlOpen * eL;     // в бутоне кончики загнуты внутрь
      var wrEff = wr * (0.46 + 0.54 * eL);
      var cupK = (0.68 - layer * 0.05) * (1 + 0.6 * (1 - eL));
      var rBase = 0.03 + layer * 0.015;
      var cosT = p.cosT, sinT = p.sinT;
      for (var iu = 0; iu < NU; iu++) {
        var u = iu / (NU - 1);
        var shp = Math.pow(Math.sin(Math.PI * (0.03 + 0.97 * u)), 0.34);
        var a = tilt + curl * u * u;
        var sa = Math.sin(a), ca = Math.cos(a);
        var r = rBase + L * u;
        var halfW = L * wrEff * shp;
        var aoT = clamp((u - 0.02) / 0.40, 0, 1);
        var ao = 0.66 + 0.34 * aoT * aoT * (3 - 2 * aoT);
        var rimFade = 1 - 0.22 * clamp((u - 0.86) / 0.14, 0, 1);
        for (var iv = 0; iv < NV; iv++) {
          var v = -1 + 2 * iv / (NV - 1);
          var off = v * halfW;
          var wx = r * cosT - off * sinT;
          var wy = r * sinT + off * cosT;
          var pp = 1 / (1 + 0.135 * wy * grow);
          var sx = cx + wx * sc * pp;
          var sy = cy - wy * sc * pp + st.bob;
          var ix = Math.round((sx - cx) / CW) + (COLS >> 1);
          var iy = Math.round((sy - cy) / CH) + ROWC;
          if (ix < 0 || ix >= COLS || iy < 0 || iy >= ROWS) continue;
          var idx = iy * COLS + ix;
          var c = cupK * v * (0.55 + 0.45 * shp);
          var nx = sa * cosT - c * sinT;
          var ny = sa * sinT + c * cosT;
          var inv = 1 / Math.sqrt(1 + c * c);
          var raw = (nx * Lx + ny * Ly + ca * Lz) * inv;
          var hd = 0.5 + 0.5 * raw;
          var hd2 = hd * hd;
          var hd8 = hd2 * hd2; hd8 *= hd8;
          var val = 0.30 + 0.50 * hd2 + 0.72 * hd8 * hd2;
          val *= ao * rimFade;
          var ev = (Math.abs(v) - 0.56) / 0.44;
          if (ev > 0) {
            if (ev > 1) ev = 1;
            val *= 1 - 0.72 * ev * ev * (3 - 2 * ev);
          }
          val = val * cellNoise[idx] + p.h;
          if (val > 1) val = 1;
          if (val < 0) val = 0;
          zbuf[idx] = 1;
          cval[idx] = val;
        }
      }
    }
  }

  /* ---------- отрисовка цветка ---------- */
  function compositeGlow(alpha) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.40 * alpha;
    ctx.drawImage(glow, 0, 0, W, H);
    ctx.globalAlpha = 0.17 * alpha;
    ctx.drawImage(glow, -W * 0.012, -H * 0.012, W * 1.024, H * 1.024);
    ctx.restore();
  }

  function drawFlower(st) {
    computeFlower(st);
    var gw = glow.width, gh = glow.height;
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.clearRect(0, 0, gw, gh);
    var gs = gw / W, rw = CW * gs + 0.7, rh = CH * gs + 0.7;
    var idx, vi;
    for (idx = 0; idx < N; idx++) {
      if (zbuf[idx] < 0) continue;
      vi = (cval[idx] * (PAL_N - 1) + 0.5) | 0;
      gctx.fillStyle = PALETTE[vi];
      gctx.fillRect(xs[idx] * gs - 0.2, ys[idx] * gs - 0.2, rw, rh);
    }
    compositeGlow(1);
    ctx.font = FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (idx = 0; idx < N; idx++) {
      if (zbuf[idx] < 0) continue;
      vi = (cval[idx] * (PAL_N - 1) + 0.5) | 0;
      ctx.fillStyle = PALETTE[vi];
      ctx.fillText(chars[idx], xs[idx], ys[idx] + CH * 0.03);
    }
  }

  /* ---------- осыпание: снимок цветка в момент 10.6 сек ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  var snap = null;
  function buildSnap() {
    var st = flowerState(RENDER_END);
    computeFlower(st);
    var arr = [];
    for (var idx = 0; idx < N; idx++) {
      if (zbuf[idx] < 0) continue;
      var r = mulberry32(idx * 2654435761 + 12345);
      arr.push({
        x: xs[idx], y: ys[idx],
        vi: (cval[idx] * (PAL_N - 1) + 0.5) | 0,
        ch: chars[idx],
        r1: r(), r2: r(), r3: r(), r4: r(), r5: r()
      });
    }
    return arr;
  }

  function drawDissolve(t) {
    if (!snap) snap = buildSnap();
    var dt = t - RENDER_END;
    var gw = glow.width, gh = glow.height;
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.clearRect(0, 0, gw, gh);
    var gs = gw / W, rw = CW * gs + 0.7, rh = CH * gs + 0.7;
    var wind = 255 * U;
    var n = snap.length, i, p, d, sp, dx, dy, x, y, a, pass;
    for (pass = 0; pass < 2; pass++) {
      if (pass === 1) {
        compositeGlow(1);
        ctx.font = FONT;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
      }
      for (i = 0; i < n; i++) {
        p = snap[i];
        d = dt - p.r5 * 0.28; if (d < 0) d = 0;
        sp = (0.42 + p.r1) * wind;
        dx = sp * d * (1 + 0.34 * d) + Math.sin(p.r2 * 6.283 + d * 6.5) * 10 * U * d;
        dy = ((p.r3 - 0.55) * 34 * d + 9 * d * d * (p.r4 - 0.3)) * U
           + Math.sin(p.r2 * 11.0 + d * 5.2) * 8 * U * d;
        x = p.x + dx;
        y = p.y + dy;
        a = 1 - d / (0.95 + p.r4 * 0.75);
        if (a <= 0.012 || x > W + 14 * U) continue;
        if (a > 1) a = 1;
        if (pass === 0) {
          gctx.globalAlpha = a;
          gctx.fillStyle = PALETTE[p.vi];
          gctx.fillRect(x * gs - 0.2, y * gs - 0.2, rw, rh);
        } else {
          ctx.globalAlpha = a;
          ctx.fillStyle = PALETTE[p.vi];
          ctx.fillText(p.ch, x, y + CH * 0.03 + d * 1.2 * U);
        }
      }
      gctx.globalAlpha = 1;
      ctx.globalAlpha = 1;
    }
  }

  /* ---------- пылинки на фоне ---------- */
  var DUST = [];
  (function () {
    var rnd = mulberry32(20261230);
    for (var i = 0; i < 88; i++) {
      DUST.push({
        x: rnd(), y: rnd(), z: Math.pow(rnd(), 2.4),
        vx: 0.003 + rnd() * 0.011, vy: (rnd() - 0.55) * 0.004,
        ph: rnd() * 6.283, sp: 0.5 + rnd() * 1.9,
        wob: 0.003 + rnd() * 0.01,
        streak: rnd() < 0.13 ? 2.4 + rnd() * 5 : 0
      });
    }
  })();

  function drawDust(gt) {
    for (var i = 0; i < DUST.length; i++) {
      var d = DUST[i];
      var x = (d.x + gt * d.vx) % 1; if (x < 0) x += 1;
      x = x * W * 1.08 - W * 0.04;
      var y = (d.y + gt * d.vy + Math.sin(gt * d.sp * 0.4 + d.ph) * d.wob) * H;
      var tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(gt * d.sp + d.ph * 1.7));
      var rad = (0.55 + d.z * 1.9) * U;
      var al = (0.22 + 0.62 * d.z) * tw;
      if (d.streak > 0) {
        var l = d.streak * U;
        var g = ctx.createLinearGradient(x, y, x - 0.92 * l, y - 0.38 * l);
        g.addColorStop(0, 'rgba(255,255,255,' + (al * 0.8).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = Math.max(0.7, rad * 0.9);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 0.92 * l, y - 0.38 * l);
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(245,241,243,' + al.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(x, y, rad, 0, 6.2832);
        ctx.fill();
      }
    }
  }

  /* ---------- огромный контурный курсор-призрак на фоне ---------- */
  var CURSOR_PTS = [[0, 0], [0, 1.0], [0.21, 0.80], [0.345, 1.07], [0.485, 1.01], [0.355, 0.745], [0.63, 0.745]];
  function drawBigCursor(gt) {
    var px = W * (0.5 + 0.34 * Math.cos(gt * 0.21 + 0.5));
    var py = H * (0.43 + 0.15 * Math.sin(gt * 0.27 + 1.3));
    var hgt = H * 0.29 * (0.92 + 0.08 * Math.sin(gt * 0.33));
    var rot = 0.22 * Math.sin(gt * 0.19 + 0.4);
    var cr = Math.cos(rot), sr = Math.sin(rot);
    ctx.save();
    ctx.beginPath();
    for (var i = 0; i < CURSOR_PTS.length; i++) {
      var ax = CURSOR_PTS[i][0] * hgt, ay = CURSOR_PTS[i][1] * hgt;
      var rx = px + ax * cr - ay * sr, ry = py + ax * sr + ay * cr;
      if (i === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
    }
    ctx.closePath();
    ctx.lineWidth = Math.max(1, 1.05 * U);
    ctx.strokeStyle = 'rgba(228,228,236,0.30)';
    ctx.setLineDash([22 * U, 9 * U, 3 * U, 12 * U, 36 * U, 16 * U]);
    ctx.lineDashOffset = -gt * 26 * U;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  /* маленькая нарисованная звёздочка-искорка */
  function drawSpark(gt) {
    var sx = W * (0.12 + 0.76 * (0.5 + 0.5 * Math.sin(gt * 0.37 + 2.1)));
    var sy = H * (0.26 + 0.48 * (0.5 + 0.5 * Math.sin(gt * 0.29 + 0.7)));
    var r = (6.5 + 2.5 * Math.sin(gt * 1.3)) * U;
    var al = 0.22 + 0.22 * (0.5 + 0.5 * Math.sin(gt * 0.9 + 1.0));
    ctx.save();
    ctx.strokeStyle = 'rgba(236,232,238,' + al.toFixed(3) + ')';
    ctx.lineWidth = Math.max(0.8, 0.95 * U);
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (var i = 0; i < 4; i++) {
      var an = gt * 0.15 + i * Math.PI / 2;
      var r1 = i % 2 ? r * 0.45 : r;
      ctx.moveTo(sx + Math.cos(an) * r * 0.16, sy + Math.sin(an) * r * 0.16);
      ctx.lineTo(sx + Math.cos(an) * r1, sy + Math.sin(an) * r1);
    }
    ctx.stroke();
    ctx.restore();
  }

  /* ---------- «исходник» для окна редактора ---------- */
  var CODE = [
    'import math, random',
    '',
    'WORD = "для*тебя*"',
    'LAYERS = [(3, .30), (4, .42), (5, .55), (5, .67), (6, .80)]',
    '',
    'def petal(layer, i, u, v, bloom):',
    '    k, length = LAYERS[layer]',
    '    phi = 2 * math.pi * i / k + layer * 0.07',
    '    tilt = mix(0.06, 0.30 + layer * 0.21, ease(bloom))',
    '    a = tilt + curl(layer, bloom) * u * u',
    '    width = length * math.sin(math.pi * u) ** 0.75',
    '    return rotate(phi, along(u * length, a), v * width)',
    '',
    'def shade(normal, light=(-0.45, -0.70, 0.55)):',
    '    diffuse = max(0.0, dot(normal, light))',
    '    rim = (1 - abs(normal.y)) ** 2 * 0.35',
    '    return 0.10 + 0.78 * diffuse + rim',
    '',
    'def render(screen, t):',
    '    bloom = ease(clamp((t - 0.72) / 1.35, 0.0, 1.0))',
    '    zbuf = [[0.0] * screen.w for _ in range(screen.h)]',
    '    for layer, (k, _) in enumerate(LAYERS):',
    '        for i in range(k):',
    '            for u, v in grid(16, 13):',
    '                p, n = petal(layer, i, u, v, bloom)',
    '                x, y, depth = project(p, yaw=t * 0.45)',
    '                if not (0 <= x < screen.w and 0 <= y < screen.h):',
    '                    continue',
    '                zbuf[y][x] = depth',
    '                ch = WORD[(x + y * 3) % len(WORD)]',
    '                screen.put(x, y, ch, pink(shade(n)))',
    '                screen.glow(radius=5, strength=0.55)',
    '',
    'def dissolve(screen, t):',
    '    for p in screen.particles:',
    '        p.x += (wind(t, p.y) * 255 + 20) * dt',
    '        p.y += math.sin(t * 3 + p.phase) * 18 * dt',
    '        p.fade(1.7)',
    '',
    'def main():',
    '    screen = Screen(title="для тебя:")',
    '    while screen.open:',
    '        t = screen.time % 15',
    '        render(screen, t) if t < 10.6 else dissolve(screen, t)',
    '        screen.flip(fps=60)',
    ''
  ];

  var KEYWORDS = {
    'def': 1, 'return': 1, 'for': 1, 'in': 1, 'if': 1, 'else': 1, 'elif': 1,
    'while': 1, 'continue': 1, 'break': 1, 'and': 1, 'or': 1, 'not': 1,
    'import': 1, 'from': 1, 'as': 1, 'pass': 1, 'None': 1, 'True': 1, 'False': 1
  };
  var BUILTINS = { max: 1, min: 1, abs: 1, len: 1, range: 1, enumerate: 1, print: 1 };

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function highlight(line) {
    var out = '', i = 0, n = line.length, prevWord = '';
    while (i < n) {
      var ch = line.charAt(i);
      if (ch === '#') {
        out += '<span class="tc">' + esc(line.slice(i)) + '</span>';
        break;
      }
      if (ch === '"' || ch === "'") {
        var j = i + 1;
        while (j < n && line.charAt(j) !== ch) j++;
        out += '<span class="ts">' + esc(line.slice(i, Math.min(n, j + 1))) + '</span>';
        i = Math.min(n, j + 1);
        prevWord = '';
        continue;
      }
      var isNum = (ch >= '0' && ch <= '9') ||
        (ch === '.' && i + 1 < n && line.charAt(i + 1) >= '0' && line.charAt(i + 1) <= '9');
      if (isNum) {
        var m = /^(?:\d+\.\d+|\d+|\.\d+)/.exec(line.slice(i));
        out += '<span class="tn">' + esc(m[0]) + '</span>';
        i += m[0].length;
        prevWord = '';
        continue;
      }
      if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
        var k = i + 1;
        while (k < n) {
          var c2 = line.charAt(k);
          if (!((c2 >= 'a' && c2 <= 'z') || (c2 >= 'A' && c2 <= 'Z') || (c2 >= '0' && c2 <= '9') || c2 === '_')) break;
          k++;
        }
        var w = line.slice(i, k), cls = 'ti';
        if (prevWord === 'def') cls = 'tf';
        else if (KEYWORDS[w] || BUILTINS[w]) cls = 'tk';
        else {
          var q = k;
          while (q < n && line.charAt(q) === ' ') q++;
          if (line.charAt(q) === '(') cls = 'tf';
        }
        out += '<span class="' + cls + '">' + esc(w) + '</span>';
        prevWord = w;
        i = k;
        continue;
      }
      if (/\s/.test(ch)) { out += ch; i++; continue; }
      out += '<span class="to">' + esc(ch) + '</span>';
      i++;
      prevWord = '';
    }
    return out;
  }

  var lineEls = [];
  function buildEditor() {
    var html = '';
    for (var i = 0; i < CODE.length; i++) {
      html += '<div class="line"><span class="no">' + (i + 1) + '</span><span class="src">' + highlight(CODE[i]) + '</span></div>';
    }
    codeEl.innerHTML = html;
    lineEls = codeEl.children;
  }

  /* ---------- заголовок и «прокрутка кода» по времени цикла ---------- */
  var lastTyped = -1, lastCaret = null, lastActive = -1, lastRegime = -1;

  function activeLineAt(t) {
    if (t < 0.48) return 44;                    // в начале показан хвост main()
    return Math.min(44, 6 + Math.floor((t - 0.48) * 2.9));
  }

  function updateOverlay(t) {
    var p = clamp((t - 0.12) / 1.25, 0, 1);
    var cnt = t <= 0.12 ? 0 : Math.round(TITLE.length * Math.pow(p, 1.15));
    if (t >= 1.45) cnt = TITLE.length;
    if (cnt !== lastTyped) {
      typedEl.textContent = TITLE.slice(0, cnt);
      lastTyped = cnt;
    }
    var typing = cnt < TITLE.length;
    var caretOn = typing || ((t * 1.15) % 1) < 0.56;
    if (caretOn !== lastCaret) {
      caretEl.style.opacity = caretOn ? '1' : '0';
      lastCaret = caretOn;
    }
    var act = activeLineAt(t);
    var regime = t < 0.48 ? 0 : 1;
    if (act !== lastActive) {
      if (lastActive >= 0 && lineEls[lastActive]) lineEls[lastActive].classList.remove('active');
      if (lineEls[act]) lineEls[act].classList.add('active');
      var top = Math.max(0, act - 3);
      if (regime === 0 && lastRegime === 1) {
        codeEl.style.transition = 'none';
        codeEl.style.transform = 'translateY(' + (-top * LINE_H_U * U) + 'px)';
        void codeEl.offsetHeight;
        codeEl.style.transition = '';
      } else {
        codeEl.style.transform = 'translateY(' + (-top * LINE_H_U * U) + 'px)';
      }
      lastActive = act;
    }
    lastRegime = regime;
  }

  function resetOverlay() {
    for (var i = 0; i < lineEls.length; i++) lineEls[i].classList.remove('active');
    lastTyped = -1;
    lastCaret = null;
    lastActive = -1;
    lastRegime = -1;
  }

  /* ---------- время: цикл 15 секунд, пыль и курсор живут непрерывно ---------- */
  var t0 = performance.now();
  var frozen = null;
  var raf = 0;
  (function () {
    var q = new URLSearchParams(location.search);
    if (q.has('t')) {
      var fv = parseFloat(q.get('t'));
      if (isFinite(fv)) frozen = ((fv % CYCLE) + CYCLE) % CYCLE;
    }
  })();

  function cycleT(now) {
    if (frozen !== null) return frozen;
    var t = ((now - t0) / 1000) % CYCLE;
    return t < 0 ? t + CYCLE : t;
  }
  function globalT(now) {
    if (frozen !== null) return frozen;
    return (now - t0) / 1000;
  }

  function frame(now) {
    var t = cycleT(now), gt = globalT(now);
    if (t < RENDER_END) snap = null;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#030304';
    ctx.fillRect(0, 0, W, H);
    drawDust(gt);
    drawBigCursor(gt);
    drawSpark(gt);
    if (t < RENDER_END) drawFlower(flowerState(t));
    else drawDissolve(t);
    updateOverlay(t);
    if (frozen === null) raf = requestAnimationFrame(frame);
  }

  function onResize() {
    resize();
    resetOverlay();
    if (frozen !== null) frame(performance.now());
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(function () { onResize(); });
    try { ro.observe(stage); } catch (e) {}
  }

  /* ---------- Telegram Mini App ---------- */
  var tg = null;
  try { tg = (window.Telegram && window.Telegram.WebApp) || null; } catch (e) {}
  function tryFullscreen() {
    if (!tg) return;
    try {
      if (tg.requestFullscreen && !tg.isFullscreen &&
          (!tg.isVersionAtLeast || tg.isVersionAtLeast('8.0'))) {
        tg.requestFullscreen();
      }
    } catch (e) {}
  }
  if (tg) {
    try {
      tg.ready();
      if (tg.expand) tg.expand();
      if (tg.setHeaderColor) tg.setHeaderColor('#000000');
      if (tg.setBackgroundColor) tg.setBackgroundColor('#030304');
      if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
      if (tg.onEvent) {
        tg.onEvent('fullscreenChanged', onResize);
        tg.onEvent('viewportChanged', onResize);
      }
      tryFullscreen();
    } catch (e) {}
  }

  /* тап по экрану: повторный запуск с начала (и попытка fullscreen, если ещё нет) */
  stage.addEventListener('pointerdown', function () {
    tryFullscreen();
    if (frozen !== null) return;
    t0 = performance.now();
    snap = null;
    resetOverlay();
  });

  /* ---------- старт ---------- */
  buildEditor();
  resize();
  resetOverlay();
  if (frozen !== null) {
    codeEl.style.transition = 'none';
    frame(performance.now());
  } else {
    t0 = performance.now();
    raf = requestAnimationFrame(frame);
  }
})();
