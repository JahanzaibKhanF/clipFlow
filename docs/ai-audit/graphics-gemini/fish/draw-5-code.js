// cycle: 1.5
function draw(ctx, t, w, h) {
  const pSwim = phase(t, 1.5);
  const pSlow = phase(t, 3.0);
  const wSwim = 2 * Math.PI * pSwim;
  const wSlow = 2 * Math.PI * pSlow;

  // 1. Background: tranquil underwater gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
  bgGrad.addColorStop(0, '#2b7391');
  bgGrad.addColorStop(0.45, '#194d68');
  bgGrad.addColorStop(1, '#0c283b');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft sunlit water surface glow at top-left
  const sunGlow = ctx.createRadialGradient(130, -20, 10, 160, 20, 320);
  sunGlow.addColorStop(0, 'rgba(175, 238, 245, 0.28)');
  sunGlow.addColorStop(0.5, 'rgba(110, 195, 215, 0.10)');
  sunGlow.addColorStop(1, 'rgba(43, 115, 145, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, w, h);

  // Gently swaying underwater sunbeams
  ctx.save();
  for (let i = 0; i < 4; i++) {
    const beamShift = Math.sin(wSlow + i * 1.3) * 14;
    const bx = 70 + i * 135 + beamShift;
    const bw = 48 + (i % 2) * 24;
    const rayGrad = ctx.createLinearGradient(bx, 0, bx + 90, h * 0.85);
    rayGrad.addColorStop(0, 'rgba(185, 242, 248, 0.11)');
    rayGrad.addColorStop(0.65, 'rgba(135, 210, 228, 0.03)');
    rayGrad.addColorStop(1, 'rgba(135, 210, 228, 0)');
    ctx.fillStyle = rayGrad;
    ctx.beginPath();
    ctx.moveTo(bx, 0);
    ctx.lineTo(bx + bw, 0);
    ctx.lineTo(bx + bw + 130, h * 0.9);
    ctx.lineTo(bx + 70, h * 0.9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Distant low-contrast seabed & swaying kelp silhouettes
  drawBackgroundScenery(ctx, w, h, wSlow);

  // Subtle drifting plankton motes
  ctx.save();
  for (let i = 0; i < 16; i++) {
    const mx = ((i * 83 + pSlow * 40) % (w + 20)) - 10;
    const my = 40 + ((i * 57) % (h - 90)) + Math.sin(wSlow + i) * 6;
    const mr = 1.1 + (i % 3) * 0.5;
    ctx.fillStyle = `rgba(200, 242, 248, ${0.12 + (i % 3) * 0.05})`;
    fillEllipse(ctx, mx, my, mr, mr, 0);
  }
  ctx.restore();

  // 2. Fish placement & overall motion (hovering swim with gentle surge & bob)
  const fishX = w * 0.51 + Math.sin(wSwim - 0.5) * 7 + Math.cos(wSlow) * 6;
  const fishY = h * 0.49 + Math.sin(wSlow) * 10 + Math.sin(wSwim * 2) * 1.5;
  const fishPitch = Math.cos(wSlow) * 0.035 - 0.02;

  // Bubbles emitted near the fish's mouth, rising seamlessly in a 3s loop
  drawBubbles(ctx, fishX + 106, fishY + 4, pSlow, wSlow);

  // 3. Draw the fish in its own local coordinate system
  ctx.save();
  ctx.translate(fishX, fishY);
  ctx.rotate(fishPitch);
  ctx.scale(1.02, 1.02);

  drawCartoonFish(ctx, pSwim, wSwim);

  ctx.restore();
}

function drawBackgroundScenery(ctx, w, h, wSlow) {
  ctx.save();

  // Farther coral ridge
  ctx.fillStyle = '#0e3044';
  smoothPath(ctx, [
    { x: -20, y: h + 10 },
    { x: -20, y: h - 38 },
    { x: 95, y: h - 54 },
    { x: 210, y: h - 34 },
    { x: 340, y: h - 48 },
    { x: 475, y: h - 30 },
    { x: 585, y: h - 52 },
    { x: w + 20, y: h - 36 },
    { x: w + 20, y: h + 10 }
  ], true);
  ctx.fill();

  // Swaying kelp ribbons (muted low contrast)
  const kelpSpots = [
    { x: 68, h: 118, w: 12, phase: 0.2 },
    { x: 92, h: 86, w: 9, phase: 1.1 },
    { x: 535, h: 130, w: 13, phase: 2.3 },
    { x: 565, h: 95, w: 10, phase: 3.1 }
  ];
  for (let i = 0; i < kelpSpots.length; i++) {
    const k = kelpSpots[i];
    const sway1 = Math.sin(wSlow + k.phase) * 8;
    const sway2 = Math.sin(wSlow + k.phase - 0.8) * 15;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(13, 46, 62, 0.78)' : 'rgba(16, 56, 72, 0.65)';
    smoothPath(ctx, [
      { x: k.x - k.w * 0.5, y: h },
      { x: k.x - k.w * 0.4 + sway1 * 0.5, y: h - k.h * 0.45 },
      { x: k.x + sway2, y: h - k.h },
      { x: k.x + k.w * 0.4 + sway1 * 0.5, y: h - k.h * 0.45 },
      { x: k.x + k.w * 0.5, y: h }
    ], true);
    ctx.fill();
  }

  // Foreground sand/reef floor
  ctx.fillStyle = '#092030';
  smoothPath(ctx, [
    { x: -20, y: h + 10 },
    { x: -20, y: h - 18 },
    { x: 140, y: h - 26 },
    { x: 310, y: h - 15 },
    { x: 490, y: h - 24 },
    { x: w + 20, y: h - 16 },
    { x: w + 20, y: h + 10 }
  ], true);
  ctx.fill();

  ctx.restore();
}

function drawBubbles(ctx, originX, originY, pSlow, wSlow) {
  ctx.save();
  for (let i = 0; i < 6; i++) {
    const life = (pSlow + i / 6) % 1;
    const rise = life * 175;
    const bx = originX + 12 + life * 22 + Math.sin(wSlow * 2 + i * 1.9) * (4 + life * 6);
    const by = originY - rise;
    const br = 2.2 + (i % 3) * 1.4 + life * 1.5;

    // Fade in near mouth, fade out near top
    const fadeIn = Math.min(1, life * 6);
    const fadeOut = Math.min(1, (1 - life) * 4);
    const alpha = 0.55 * fadeIn * fadeOut;

    if (alpha > 0.01) {
      ctx.strokeStyle = `rgba(210, 248, 255, ${alpha})`;
      ctx.lineWidth = 1.1;
      ctx.fillStyle = `rgba(175, 235, 250, ${alpha * 0.25})`;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tiny specular dot on top-left of bubble
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha * 0.9})`;
      fillEllipse(ctx, bx - br * 0.35, by - br * 0.35, br * 0.28, br * 0.22, -0.6);
    }
  }
  ctx.restore();
}

function drawCartoonFish(ctx, pSwim, wSwim) {
  // Spine joints from snout (0) through body (1..4), peduncle (5), to tail fin (6..7)
  const segLens = [0, 36, 40, 40, 38, 30, 34, 36];
  const amps = [0.05, 0.04, 0.08, 0.15, 0.24, 0.36, 0.50, 0.64];
  const lags = [-0.2, 0.25, 0.65, 1.15, 1.65, 2.20, 2.75, 3.30];

  const theta = [];
  for (let i = 0; i < 8; i++) {
    theta.push(amps[i] * Math.sin(wSwim - lags[i]));
  }

  // Anchor spine at center of mass s[2]
  const spine = new Array(8);
  spine[2] = { x: 18, y: 0, a: theta[2] };
  spine[1] = {
    x: spine[2].x + segLens[2] * Math.cos(theta[1]),
    y: spine[2].y + segLens[2] * Math.sin(theta[1]),
    a: theta[1]
  };
  spine[0] = {
    x: spine[1].x + segLens[1] * Math.cos(theta[0]),
    y: spine[1].y + segLens[1] * Math.sin(theta[0]),
    a: theta[0]
  };
  for (let i = 3; i < 8; i++) {
    spine[i] = {
      x: spine[i - 1].x - segLens[i] * Math.cos(theta[i]),
      y: spine[i - 1].y - segLens[i] * Math.sin(theta[i]),
      a: theta[i]
    };
  }

  // Helper to sample smoothly along the spine
  function sampleSpine(idxFloat) {
    const idx = Math.max(0, Math.min(6.999, idxFloat));
    const i0 = Math.floor(idx);
    const f = idx - i0;
    const p0 = spine[i0];
    const p1 = spine[i0 + 1];
    return {
      x: p0.x + (p1.x - p0.x) * f,
      y: p0.y + (p1.y - p0.y) * f,
      a: p0.a + (p1.a - p0.a) * f
    };
  }

  function offsetPoint(pt, distUp) {
    // y grows downward: upward normal is (sin(a), -cos(a))
    return {
      x: pt.x + Math.sin(pt.a) * distUp,
      y: pt.y - Math.cos(pt.a) * distUp
    };
  }

  // --- FAR SIDE FINS (drawn behind body, darker/cooler tone) ---
  drawPelvicFin(ctx, sampleSpine(2.0), wSwim + 0.8, true);
  drawPectoralFin(ctx, sampleSpine(1.15), wSwim + 1.1, true);

  // --- DORSAL & ANAL FINS (attached to spine, behind body edge for seamless overlap) ---
  drawDorsalFin(ctx, sampleSpine, offsetPoint, wSwim);
  drawAnalFin(ctx, sampleSpine, offsetPoint, wSwim);

  // --- CAUDAL (TAIL) FIN ---
  drawTailFin(ctx, spine, offsetPoint, wSwim);

  // --- MAIN BODY SILHOUETTE ---
  // Body half-heights (dorsal & ventral) at key spine stations
  const stations = [
    { t: 0.0, rTop: 6, rBot: 6 },
    { t: 0.45, rTop: 29, rBot: 23 },
    { t: 1.0, rTop: 44, rBot: 39 },
    { t: 1.8, rTop: 54, rBot: 50 },
    { t: 2.7, rTop: 47, rBot: 45 },
    { t: 3.6, rTop: 31, rBot: 30 },
    { t: 4.4, rTop: 15, rBot: 15 },
    { t: 5.05, rTop: 9.5, rBot: 9.5 }
  ];

  const snoutTip = {
    x: spine[0].x + Math.cos(spine[0].a) * 11,
    y: spine[0].y + Math.sin(spine[0].a) * 11 + 2
  };

  const bodyPts = [snoutTip];
  for (let i = 0; i < stations.length; i++) {
    const sp = sampleSpine(stations[i].t);
    bodyPts.push(offsetPoint(sp, stations[i].rTop));
  }
  for (let i = stations.length - 1; i >= 0; i--) {
    const sp = sampleSpine(stations[i].t);
    bodyPts.push(offsetPoint(sp, -stations[i].rBot));
  }

  // Body base shading: sunlit warm tangerine-gold top to coral-orange mid to creamy belly
  ctx.save();
  smoothPath(ctx, bodyPts, true);

  const sMid = sampleSpine(2.0);
  const bodyGrad = ctx.createLinearGradient(
    sMid.x - 10, sMid.y - 56,
    sMid.x + 12, sMid.y + 54
  );
  bodyGrad.addColorStop(0, '#ffbd4a');
  bodyGrad.addColorStop(0.28, '#ff7d26');
  bodyGrad.addColorStop(0.62, '#e84d22');
  bodyGrad.addColorStop(0.84, '#f7cfa8');
  bodyGrad.addColorStop(1, '#c99ba8');
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // Clip inside body for markings, scale highlights, and core shadows
  ctx.clip();

  // Soft ambient shadow along lower belly & underside of tail peduncle
  const bellyShadow = ctx.createLinearGradient(0, sMid.y + 18, 0, sMid.y + 58);
  bellyShadow.addColorStop(0, 'rgba(65, 32, 68, 0)');
  bellyShadow.addColorStop(1, 'rgba(42, 24, 58, 0.34)');
  ctx.fillStyle = bellyShadow;
  ctx.fillRect(-140, -90, 280, 180);

  // Expressive cream-white organic reef-fish bands edged in deep navy
  drawBodyBand(ctx, sampleSpine, offsetPoint, 1.35, 1.75, 58);
  drawBodyBand(ctx, sampleSpine, offsetPoint, 3.05, 3.45, 52);

  // Subtle crescent scale highlights on the sunlit upper flank
  ctx.strokeStyle = 'rgba(255, 240, 195, 0.26)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const sp = sampleSpine(1.9 + col * 0.38 + (row % 2) * 0.18);
      const pt = offsetPoint(sp, 28 - row * 12);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6.5, -0.85, 0.85);
      ctx.stroke();
    }
  }

  // Sunlit rim highlight along the top ridge of head and back
  const rimPts = [];
  for (let i = 0; i < stations.length - 1; i++) {
    const sp = sampleSpine(stations[i].t);
    rimPts.push(offsetPoint(sp, stations[i].rTop - 2.5));
  }
  ctx.strokeStyle = 'rgba(255, 246, 210, 0.55)';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  smoothPath(ctx, rimPts, false);
  ctx.stroke();

  ctx.restore();

  // Crisp subtle outline around the body for cartoon clarity
  ctx.save();
  smoothPath(ctx, bodyPts, true);
  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 2.0;
  ctx.stroke();
  ctx.restore();

  // --- GILL COVER (OPERCULUM) ---
  drawGillCover(ctx, sampleSpine(1.25), wSwim);

  // --- MOUTH & CHEEK ---
  drawMouthAndCheek(ctx, sampleSpine(0.15), snoutTip, wSwim);

  // --- EXPRESSIVE EYE ---
  drawEye(ctx, sampleSpine(0.55), wSwim);

  // --- NEAR SIDE FINS (drawn in front of body, warmer/brighter tone) ---
  drawPelvicFin(ctx, sampleSpine(2.05), wSwim, false);
  drawPectoralFin(ctx, sampleSpine(1.22), wSwim, false);
}

function drawBodyBand(ctx, sampleSpine, offsetPoint, tFront, tBack, span) {
  const sF = sampleSpine(tFront);
  const sM = sampleSpine((tFront + tBack) * 0.5);
  const sB = sampleSpine(tBack);

  const pts = [
    offsetPoint(sF, span),
    offsetPoint(sB, span),
    offsetPoint(sB, -span),
    offsetPoint(sF, -span)
  ];

  // Deep navy border
  ctx.save();
  smoothPath(ctx, pts, true);
  ctx.strokeStyle = '#1b2845';
  ctx.lineWidth = 5.5;
  ctx.stroke();

  // Cream-white gradient inside band (lit top, shaded bottom)
  const bandGrad = ctx.createLinearGradient(sM.x, sM.y - 45, sM.x, sM.y + 45);
  bandGrad.addColorStop(0, '#fff9eb');
  bandGrad.addColorStop(0.55, '#f7ebd7');
  bandGrad.addColorStop(1, '#cbb6c4');
  ctx.fillStyle = bandGrad;
  ctx.fill();
  ctx.restore();
}

function drawTailFin(ctx, spine, offsetPoint, wSwim) {
  const s5 = spine[5];
  const s6 = spine[6];
  const s7 = spine[7];
  const whip = Math.sin(wSwim - 3.6) * 8;

  const topBase = offsetPoint(s5, 9);
  const botBase = offsetPoint(s5, -9);

  const topMid = offsetPoint(s6, 29);
  const botMid = offsetPoint(s6, -29);

  const topTip = offsetPoint(s7, 48);
  topTip.y += whip * 0.6;
  const botTip = offsetPoint(s7, -48);
  botTip.y += whip * 0.6;

  // Graceful lyre-fork notch in the middle
  const notch = {
    x: (s6.x + s7.x) * 0.52,
    y: (s6.y + s7.y) * 0.52 + whip * 0.35
  };

  const tailPts = [
    topBase,
    topMid,
    topTip,
    notch,
    botTip,
    botMid,
    botBase
  ];

  ctx.save();
  smoothPath(ctx, tailPts, true);
  const tGrad = ctx.createLinearGradient(s5.x, s5.y - 30, s7.x, s7.y + 30);
  tGrad.addColorStop(0, '#ff8d2e');
  tGrad.addColorStop(0.45, '#ffba49');
  tGrad.addColorStop(0.82, '#ffe49e');
  tGrad.addColorStop(1, 'rgba(255, 232, 185, 0.88)');
  ctx.fillStyle = tGrad;
  ctx.fill();

  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Delicate fin rays
  ctx.strokeStyle = 'rgba(180, 65, 25, 0.34)';
  ctx.lineWidth = 1.2;
  ctx.lineCap = 'round';
  const rayFracs = [-0.72, -0.4, 0, 0.4, 0.72];
  for (let i = 0; i < rayFracs.length; i++) {
    const f = rayFracs[i];
    const pStart = offsetPoint(s5, f * 7);
    const pMid = offsetPoint(s6, f * 22);
    const pEnd = {
      x: (f === 0 ? notch.x + 8 : (topTip.x + botTip.x) * 0.5 + (s7.x - s6.x) * 0.12),
      y: (topTip.y + botTip.y) * 0.5 + f * 38
    };
    smoothPath(ctx, [pStart, pMid, pEnd], false);
    ctx.stroke();
  }
  ctx.restore();
}

function drawDorsalFin(ctx, sampleSpine, offsetPoint, wSwim) {
  const trail = Math.sin(wSwim - 2.1) * 5;
  const b0 = offsetPoint(sampleSpine(1.65), 45);
  const b1 = offsetPoint(sampleSpine(2.5), 43);
  const b2 = offsetPoint(sampleSpine(3.35), 29);
  const b3 = offsetPoint(sampleSpine(4.05), 14);

  const t0 = offsetPoint(sampleSpine(1.95), 74);
  t0.y += trail * 0.4;
  const t1 = offsetPoint(sampleSpine(2.75), 78);
  t1.x -= 6;
  t1.y += trail * 0.7;
  const t2 = offsetPoint(sampleSpine(3.55), 62);
  t2.x -= 10;
  t2.y += trail;

  const pts = [b0, t0, t1, t2, b3, b2, b1];

  ctx.save();
  smoothPath(ctx, pts, true);
  const dGrad = ctx.createLinearGradient(b1.x, t1.y, b1.x, b1.y);
  dGrad.addColorStop(0, '#ffe194');
  dGrad.addColorStop(0.45, '#ffa73b');
  dGrad.addColorStop(1, '#e85524');
  ctx.fillStyle = dGrad;
  ctx.fill();

  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // Fin rays
  ctx.strokeStyle = 'rgba(175, 55, 20, 0.35)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 4; i++) {
    const f = (i + 0.5) / 4;
    const bs = offsetPoint(sampleSpine(1.8 + f * 1.9), 42 - f * 20);
    const tp = offsetPoint(sampleSpine(2.0 + f * 1.8), 68 - f * 10);
    tp.x -= 4;
    tp.y += trail * (0.4 + f * 0.5);
    smoothPath(ctx, [bs, tp], false);
    ctx.stroke();
  }
  ctx.restore();
}

function drawAnalFin(ctx, sampleSpine, offsetPoint, wSwim) {
  const trail = Math.sin(wSwim - 2.3) * 4;
  const b0 = offsetPoint(sampleSpine(2.95), -36);
  const b1 = offsetPoint(sampleSpine(3.65), -24);
  const b2 = offsetPoint(sampleSpine(4.25), -12);

  const t0 = offsetPoint(sampleSpine(3.25), -56);
  t0.x -= 4;
  t0.y += trail * 0.5;
  const t1 = offsetPoint(sampleSpine(3.95), -49);
  t1.x -= 9;
  t1.y += trail;

  ctx.save();
  smoothPath(ctx, [b0, t0, t1, b2, b1], true);
  const aGrad = ctx.createLinearGradient(b0.x, b0.y, t1.x, t1.y);
  aGrad.addColorStop(0, '#d94822');
  aGrad.addColorStop(0.55, '#ff9838');
  aGrad.addColorStop(1, '#ffd485');
  ctx.fillStyle = aGrad;
  ctx.fill();

  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 1.7;
  ctx.stroke();
  ctx.restore();
}

function drawPelvicFin(ctx, sp, wPhase, isFar) {
  const swing = Math.sin(wPhase - 1.2) * 0.18;
  const attach = {
    x: sp.x + Math.sin(sp.a) * (-40),
    y: sp.y - Math.cos(sp.a) * (-40)
  };
  if (isFar) {
    attach.x += 7;
    attach.y -= 2;
  }

  ctx.save();
  ctx.translate(attach.x, attach.y);
  ctx.rotate(sp.a + swing + (isFar ? 0.12 : 0));
  const sc = isFar ? 0.82 : 1.0;
  ctx.scale(sc, sc);

  smoothPath(ctx, [
    { x: 4, y: -3 },
    { x: -10, y: 14 },
    { x: -24, y: 21 },
    { x: -20, y: 6 },
    { x: -6, y: -4 }
  ], true);

  if (isFar) {
    ctx.fillStyle = '#b84228';
  } else {
    const pGrad = ctx.createLinearGradient(0, 0, -22, 20);
    pGrad.addColorStop(0, '#ff8029');
    pGrad.addColorStop(1, '#ffcf7d');
    ctx.fillStyle = pGrad;
  }
  ctx.fill();
  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();
}

function drawPectoralFin(ctx, sp, wPhase, isFar) {
  const paddle = Math.sin(wPhase + 0.4) * 0.55;
  const sweepScaleX = 0.88 + 0.16 * Math.cos(wPhase + 0.4);
  const sweepScaleY = 1.0 - 0.10 * Math.cos(wPhase + 0.4);
  const flex = Math.cos(wPhase + 0.4) * 5.5;
  const attach = {
    x: sp.x + Math.sin(sp.a) * (-10),
    y: sp.y - Math.cos(sp.a) * (-10)
  };
  if (isFar) {
    attach.x += 18;
    attach.y += 14;
  }

  ctx.save();
  ctx.translate(attach.x, attach.y);
  ctx.rotate(sp.a + paddle + (isFar ? 0.25 : 0.05));
  const sc = isFar ? 0.78 : 1.0;
  ctx.scale(sc * sweepScaleX, sc * sweepScaleY);

  const finPts = [
    { x: 2, y: -4 },
    { x: -14, y: -12 + flex * 0.35 },
    { x: -34, y: -4 + flex },
    { x: -32, y: 14 + flex },
    { x: -12, y: 16 + flex * 0.35 },
    { x: 2, y: 5 }
  ];

  smoothPath(ctx, finPts, true);
  if (isFar) {
    ctx.fillStyle = '#a83c26';
  } else {
    const pecGrad = ctx.createLinearGradient(2, 0, -34, 6);
    pecGrad.addColorStop(0, '#ff8c2e');
    pecGrad.addColorStop(0.55, '#ffbe55');
    pecGrad.addColorStop(1, 'rgba(255, 232, 175, 0.92)');
    ctx.fillStyle = pecGrad;
  }
  ctx.fill();

  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 1.7;
  ctx.stroke();

  if (!isFar) {
    ctx.strokeStyle = 'rgba(170, 60, 20, 0.35)';
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      smoothPath(ctx, [
        { x: -2, y: i * 2 },
        { x: -24, y: i * 7 + 1 + flex * 0.75 }
      ], false);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawGillCover(ctx, sp, wSwim) {
  const breathe = Math.sin(wSwim + 0.3) * 1.4;
  ctx.save();
  ctx.translate(sp.x, sp.y + 4);
  ctx.rotate(sp.a);

  // Soft shadow behind the gill flap
  ctx.strokeStyle = 'rgba(60, 18, 28, 0.42)';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(-4 + breathe, 0, 21, -0.78, 0.88);
  ctx.stroke();

  // Main gill curve
  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.arc(-5 + breathe, 0, 21, -0.78, 0.88);
  ctx.stroke();

  // Subtle sunlit highlight on gill ridge
  ctx.strokeStyle = 'rgba(255, 232, 185, 0.45)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(-2 + breathe, 0, 20, -0.65, 0.55);
  ctx.stroke();

  ctx.restore();
}

function drawMouthAndCheek(ctx, sp, snoutTip, wSwim) {
  const open = Math.max(0, Math.sin(wSwim + 0.5)) * 1.8;
  ctx.save();

  // Cute rosy cheek blush
  ctx.fillStyle = 'rgba(255, 115, 110, 0.35)';
  fillEllipse(ctx, sp.x - 10, sp.y + 12, 8.5, 5.2, sp.a - 0.15);

  // Smiling / slightly parted cartoon mouth
  const mx = snoutTip.x - 2;
  const my = snoutTip.y + 6;
  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  smoothPath(ctx, [
    { x: mx, y: my - 1 },
    { x: mx - 8, y: my + 3 + open * 0.4 },
    { x: mx - 17, y: my + 1 }
  ], false);
  ctx.stroke();

  // Lower lip line
  ctx.strokeStyle = 'rgba(59, 29, 38, 0.7)';
  ctx.lineWidth = 1.6;
  smoothPath(ctx, [
    { x: mx - 3, y: my + 4 + open },
    { x: mx - 10, y: my + 6 + open }
  ], false);
  ctx.stroke();

  ctx.restore();
}

function drawEye(ctx, sp, wSwim) {
  const ex = sp.x + Math.sin(sp.a) * 10 + 4;
  const ey = sp.y - Math.cos(sp.a) * 10;

  ctx.save();
  ctx.translate(ex, ey);
  ctx.rotate(sp.a);

  // Subtle socket shading
  ctx.fillStyle = 'rgba(95, 30, 20, 0.25)';
  fillEllipse(ctx, 1, 1.5, 13.5, 14.5, 0);

  // Sclera (warm ivory white)
  const scleraGrad = ctx.createRadialGradient(-3, -4, 2, 0, 0, 14);
  scleraGrad.addColorStop(0, '#ffffff');
  scleraGrad.addColorStop(0.75, '#f5efe6');
  scleraGrad.addColorStop(1, '#d1c4c8');
  ctx.fillStyle = scleraGrad;
  fillEllipse(ctx, 0, 0, 12.2, 13.2, -0.08);

  ctx.strokeStyle = '#3b1d26';
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.ellipse(0, 0, 12.2, 13.2, -0.08, 0, Math.PI * 2);
  ctx.stroke();

  // Iris (deep ocean teal-navy)
  const gazeX = 2.6 + Math.sin(wSwim) * 0.4;
  const gazeY = 0.2;
  const irisGrad = ctx.createRadialGradient(gazeX - 2, gazeY - 2, 1, gazeX, gazeY, 8);
  irisGrad.addColorStop(0, '#2a6f8e');
  irisGrad.addColorStop(0.65, '#132a47');
  irisGrad.addColorStop(1, '#091426');
  ctx.fillStyle = irisGrad;
  fillEllipse(ctx, gazeX, gazeY, 7.2, 8.2, 0);

  // Pupil
  ctx.fillStyle = '#070b14';
  fillEllipse(ctx, gazeX + 0.6, gazeY, 4.1, 4.9, 0);

  // Primary top-left catchlight & secondary bounce glint
  ctx.fillStyle = '#ffffff';
  fillEllipse(ctx, gazeX - 2.4, gazeY - 3.2, 2.6, 2.1, -0.45);
  ctx.fillStyle = 'rgba(220, 248, 255, 0.85)';
  fillEllipse(ctx, gazeX + 2.5, gazeY + 3.1, 1.1, 1.1, 0);

  // Expressive friendly upper brow ridge
  ctx.strokeStyle = '#6e281d';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, -1, 14.2, -2.35, -0.75);
  ctx.stroke();

  ctx.restore();
}
