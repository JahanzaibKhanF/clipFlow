// cycle: 1.5

function draw(ctx, t, w, h) {
  ctx.save();

  // 1. Background: Underwater gradient + soft sunbeams + distant seabed & kelp
  drawBackground(ctx, t, w, h);

  // 2. Rising bubbles (ambient 3s seamless loop)
  drawBubbles(ctx, t, w, h);

  // 3. Hero Subject: Cartoon Fish (roughly half the frame height, centered)
  const swimPhase = phase(t, 1.5) * Math.PI * 2;
  const slowPhase = phase(t, 3.0) * Math.PI * 2;

  const fishX = w * 0.49 + Math.sin(slowPhase) * 8;
  const fishY = h * 0.48 + Math.sin(swimPhase) * 6;
  const fishScale = (h / 360) * 1.05;

  drawFish(ctx, t, fishX, fishY, fishScale);

  // 4. Subtle foreground bubbles for depth
  drawForegroundBubbles(ctx, t, w, h);

  ctx.restore();
}

function drawBackground(ctx, t, w, h) {
  // Water gradient (light from top-left)
  const bgGrad = ctx.createLinearGradient(0, 0, w * 0.3, h);
  bgGrad.addColorStop(0, '#5ad2e6');
  bgGrad.addColorStop(0.45, '#2596be');
  bgGrad.addColorStop(1, '#12537a');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft diagonal sunbeams from top-left
  const beamPhase = phase(t, 3.0) * Math.PI * 2;
  ctx.save();
  for (let i = 0; i < 4; i++) {
    const shift = Math.sin(beamPhase + i * 1.4) * 12;
    const xTop = 40 + i * 135 + shift;
    const beamGrad = ctx.createLinearGradient(xTop, 0, xTop + 140, h * 0.85);
    beamGrad.addColorStop(0, 'rgba(210, 252, 255, 0.16)');
    beamGrad.addColorStop(0.7, 'rgba(180, 245, 255, 0.04)');
    beamGrad.addColorStop(1, 'rgba(180, 245, 255, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(xTop - 35, 0);
    ctx.lineTo(xTop + 45, 0);
    ctx.lineTo(xTop + 210, h);
    ctx.lineTo(xTop + 60, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Distant muted kelp silhouettes (low contrast)
  drawSeaweed(ctx, w * 0.1, h + 10, 170, 16, phase(t, 3.0) * Math.PI * 2, '#146982', 0.55);
  drawSeaweed(ctx, w * 0.16, h + 10, 125, 13, phase(t, 3.0) * Math.PI * 2 + 1.1, '#187891', 0.45);
  drawSeaweed(ctx, w * 0.84, h + 10, 185, 18, phase(t, 3.0) * Math.PI * 2 + 2.2, '#146982', 0.5);
  drawSeaweed(ctx, w * 0.91, h + 10, 130, 14, phase(t, 3.0) * Math.PI * 2 + 0.5, '#1a819b', 0.4);

  // Soft sandy seabed at bottom
  const sandGrad = ctx.createLinearGradient(0, h - 42, 0, h);
  sandGrad.addColorStop(0, '#2a7b8c');
  sandGrad.addColorStop(1, '#1a5a6e');
  ctx.fillStyle = sandGrad;
  smoothPath(ctx, [
    { x: -20, y: h + 10 },
    { x: -20, y: h - 22 },
    { x: w * 0.25, y: h - 30 },
    { x: w * 0.55, y: h - 20 },
    { x: w * 0.85, y: h - 28 },
    { x: w + 20, y: h - 22 },
    { x: w + 20, y: h + 10 }
  ], true);
  ctx.fill();
}

function drawSeaweed(ctx, baseX, baseY, height, width, swayAngle, color, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;

  const segs = 5;
  const leftPts = [];
  const rightPts = [];

  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const sway = Math.sin(swayAngle - f * 2.2) * (f * f * 22);
    const cx = baseX + sway;
    const cy = baseY - f * height;
    const halfW = width * (1 - f * 0.82) * (0.8 + 0.2 * Math.sin(f * Math.PI * 3));
    leftPts.push({ x: cx - halfW, y: cy });
    rightPts.unshift({ x: cx + halfW, y: cy });
  }

  const tip = {
    x: baseX + Math.sin(swayAngle - 2.4) * 24,
    y: baseY - height - 6
  };

  smoothPath(ctx, [...leftPts, tip, ...rightPts], true);
  ctx.fill();
  ctx.restore();
}

function drawBubbles(ctx, t, w, h) {
  const bubbles = [
    { x: 0.24, yStart: 0.88, yEnd: 0.08, r: 4.5, offset: 0.1 },
    { x: 0.28, yStart: 0.92, yEnd: 0.12, r: 3.0, offset: 0.55 },
    { x: 0.72, yStart: 0.85, yEnd: 0.05, r: 5.0, offset: 0.3 },
    { x: 0.76, yStart: 0.95, yEnd: 0.15, r: 3.5, offset: 0.8 },
    { x: 0.63, yStart: 0.52, yEnd: -0.05, r: 5.5, offset: 0.0 },
    { x: 0.66, yStart: 0.50, yEnd: -0.05, r: 3.8, offset: 0.48 },
    { x: 0.61, yStart: 0.54, yEnd: -0.05, r: 2.8, offset: 0.76 }
  ];

  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    const p = phase(t + b.offset * 3.0, 3.0);
    const bx = w * b.x + Math.sin(p * Math.PI * 4 + i) * 7;
    const by = h * (b.yStart + (b.yEnd - b.yStart) * p);
    const fade = Math.sin(p * Math.PI);
    drawBubble(ctx, bx, by, b.r, fade * 0.65);
  }
}

function drawForegroundBubbles(ctx, t, w, h) {
  const fg = [
    { x: 0.18, yStart: 0.98, yEnd: -0.05, r: 6.5, offset: 0.22 },
    { x: 0.88, yStart: 0.95, yEnd: -0.05, r: 6.0, offset: 0.65 }
  ];
  for (let i = 0; i < fg.length; i++) {
    const b = fg[i];
    const p = phase(t + b.offset * 3.0, 3.0);
    const bx = w * b.x + Math.sin(p * Math.PI * 2 + i * 2) * 10;
    const by = h * (b.yStart + (b.yEnd - b.yStart) * p);
    const fade = Math.sin(p * Math.PI);
    drawBubble(ctx, bx, by, b.r, fade * 0.45);
  }
}

function drawBubble(ctx, x, y, r, alpha) {
  if (alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = 'rgba(210, 248, 255, 0.25)';
  ctx.strokeStyle = 'rgba(235, 253, 255, 0.75)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Top-left specular dot
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.beginPath();
  ctx.arc(x - r * 0.35, y - r * 0.35, Math.max(1, r * 0.26), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFish(ctx, t, cx, cy, scale) {
  const swimPhase = phase(t, 1.5) * Math.PI * 2;
  const breathPhase = phase(t, 3.0) * Math.PI * 2;
  const outline = '#3a1d19';

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // Subtle pitch oscillation synced with swim stroke
  const pitch = Math.cos(swimPhase) * 0.04;
  ctx.rotate(pitch);

  // Spine wave function: s=0 (nose) -> s=1 (tail peduncle)
  const spineY = (s) => Math.sin(swimPhase - s * 2.5) * (2 + s * s * 15);

  const yNose = spineY(0.0);
  const yFore = spineY(0.14);
  const yEye = spineY(0.30);
  const yMid = spineY(0.52);
  const yHind = spineY(0.76);
  const yPed = spineY(1.0);

  // --- 1. FAR-SIDE FINS (darker, opposite phase) ---
  // Far pectoral fin peeking below belly
  const farPectAngle = Math.sin(swimPhase - 1.0 + Math.PI) * 0.28 + 0.38;
  ctx.save();
  ctx.translate(32, yEye + 40);
  ctx.rotate(farPectAngle);
  ctx.fillStyle = '#c4492c';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.4;
  smoothPath(ctx, [
    { x: 0, y: -4 },
    { x: -16, y: 10 },
    { x: -24, y: 26 },
    { x: -8, y: 30 },
    { x: 6, y: 14 }
  ], true);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Far pelvic fin
  ctx.save();
  ctx.translate(-8, yMid + 46);
  ctx.rotate(Math.sin(swimPhase - 1.8 + Math.PI) * 0.16 + 0.22);
  ctx.fillStyle = '#c4492c';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.2;
  smoothPath(ctx, [
    { x: 6, y: -4 },
    { x: -14, y: 14 },
    { x: -24, y: 24 },
    { x: -6, y: 24 },
    { x: 10, y: 8 }
  ], true);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // --- 2. TAIL FIN (Caudal fin with follow-through & foreshortening) ---
  const tailLag = Math.sin(swimPhase - 3.5) * 24;
  const tailSpread = 1 + Math.cos(swimPhase - 3.0) * 0.1;
  const tailLen = 74 - Math.abs(Math.sin(swimPhase - 3.1)) * 9;

  const tailGrad = ctx.createLinearGradient(-78, yPed - 40, -78 - tailLen, yPed + 40);
  tailGrad.addColorStop(0, '#ff6d3b');
  tailGrad.addColorStop(0.55, '#ff9c38');
  tailGrad.addColorStop(1, '#ffe066');

  ctx.fillStyle = tailGrad;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.8;
  ctx.lineJoin = 'round';

  const tailPts = [
    { x: -74, y: yPed - 11 },
    { x: -74 - tailLen * 0.45, y: yPed - 34 * tailSpread + tailLag * 0.35 },
    { x: -74 - tailLen * 0.96, y: yPed - 54 * tailSpread + tailLag * 0.85 },
    { x: -74 - tailLen * 0.84, y: yPed - 18 * tailSpread + tailLag * 0.65 },
    { x: -74 - tailLen * 0.56, y: yPed + tailLag * 0.45 },
    { x: -74 - tailLen * 0.80, y: yPed + 20 * tailSpread + tailLag * 0.65 },
    { x: -74 - tailLen * 0.90, y: yPed + 50 * tailSpread + tailLag * 0.85 },
    { x: -74 - tailLen * 0.42, y: yPed + 30 * tailSpread + tailLag * 0.35 },
    { x: -74, y: yPed + 11 }
  ];
  smoothPath(ctx, tailPts, true);
  ctx.fill();
  ctx.stroke();

  // Subtle tail fin rays
  ctx.save();
  ctx.strokeStyle = 'rgba(180, 60, 25, 0.35)';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  const rayTargets = [
    { x: -74 - tailLen * 0.78, y: yPed - 38 * tailSpread + tailLag * 0.7 },
    { x: -74 - tailLen * 0.62, y: yPed - 14 * tailSpread + tailLag * 0.5 },
    { x: -74 - tailLen * 0.62, y: yPed + 14 * tailSpread + tailLag * 0.5 },
    { x: -74 - tailLen * 0.74, y: yPed + 35 * tailSpread + tailLag * 0.7 }
  ];
  for (let i = 0; i < rayTargets.length; i++) {
    ctx.beginPath();
    ctx.moveTo(-78, yPed);
    ctx.quadraticCurveTo(
      (-78 + rayTargets[i].x) * 0.5,
      yPed + tailLag * 0.2,
      rayTargets[i].x,
      rayTargets[i].y
    );
    ctx.stroke();
  }
  ctx.restore();

  // --- 3. DORSAL FIN (waving along top back) ---
  const dorsalWave = Math.sin(swimPhase - 2.3) * 9;
  const dorsalGrad = ctx.createLinearGradient(0, yMid - 48, -20, yMid - 95);
  dorsalGrad.addColorStop(0, '#ff6536');
  dorsalGrad.addColorStop(0.65, '#ff9a36');
  dorsalGrad.addColorStop(1, '#ffd95e');

  ctx.fillStyle = dorsalGrad;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.6;
  smoothPath(ctx, [
    { x: 24, y: yEye - 40 },
    { x: 8, y: yMid - 74 + dorsalWave * 0.3 },
    { x: -16, y: yMid - 88 + dorsalWave * 0.7 },
    { x: -42, y: yHind - 70 + dorsalWave },
    { x: -62, y: yHind - 50 + dorsalWave * 0.9 },
    { x: -50, y: yHind - 26 },
    { x: -10, y: yMid - 44 }
  ], true);
  ctx.fill();
  ctx.stroke();

  // --- 4. ANAL FIN (lower rear) ---
  const analWave = Math.sin(swimPhase - 2.6) * 7;
  ctx.fillStyle = dorsalGrad;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.5;
  smoothPath(ctx, [
    { x: -30, y: yHind + 28 },
    { x: -42, y: yHind + 56 + analWave * 0.6 },
    { x: -66, y: yHind + 54 + analWave },
    { x: -66, y: yPed + 14 }
  ], true);
  ctx.fill();
  ctx.stroke();

  // --- 5. MAIN BODY ---
  const bodyPts = [
    { x: 94, y: yNose + 2 },       // nose tip
    { x: 84, y: yFore - 20 },      // upper snout
    { x: 60, y: yFore - 38 },      // forehead
    { x: 30, y: yEye - 52 },       // upper head
    { x: -4, y: yMid - 56 },       // top back
    { x: -44, y: yHind - 36 },     // upper hind
    { x: -80, y: yPed - 13 },      // top peduncle
    { x: -84, y: yPed },           // peduncle back
    { x: -80, y: yPed + 13 },      // bottom peduncle
    { x: -44, y: yHind + 35 },     // lower hind
    { x: -2, y: yMid + 54 },       // belly
    { x: 34, y: yEye + 48 },       // chest
    { x: 66, y: yFore + 30 },      // chin
    { x: 88, y: yNose + 14 }       // lower lip
  ];

  // Body gradient (top-left light -> warm coral -> creamy gold belly)
  const bodyGrad = ctx.createLinearGradient(25, yMid - 65, 5, yMid + 60);
  bodyGrad.addColorStop(0, '#ffb347');
  bodyGrad.addColorStop(0.32, '#ff7038');
  bodyGrad.addColorStop(0.7, '#ff5938');
  bodyGrad.addColorStop(1, '#ffe29a');

  ctx.save();
  smoothPath(ctx, bodyPts, true);
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // Clip inside body for stripes, belly shading, and top highlight
  ctx.clip();

  // Soft warm belly glow
  const bellyGrad = ctx.createRadialGradient(18, yMid + 48, 8, 15, yMid + 42, 68);
  bellyGrad.addColorStop(0, 'rgba(255, 246, 200, 0.75)');
  bellyGrad.addColorStop(1, 'rgba(255, 210, 140, 0)');
  ctx.fillStyle = bellyGrad;
  fillEllipse(ctx, 16, yMid + 40, 66, 32, 0.05);

  // Decorative warm tropical bands (soft, organic curves)
  ctx.fillStyle = 'rgba(255, 232, 165, 0.48)';
  smoothPath(ctx, [
    { x: 18, y: yEye - 58 },
    { x: 8, y: yMid - 10 },
    { x: 16, y: yMid + 58 },
    { x: 2, y: yMid + 58 },
    { x: -6, y: yMid - 10 },
    { x: 4, y: yEye - 58 }
  ], true);
  ctx.fill();

  smoothPath(ctx, [
    { x: -24, y: yHind - 50 },
    { x: -32, y: yHind },
    { x: -24, y: yHind + 44 },
    { x: -36, y: yHind + 44 },
    { x: -44, y: yHind },
    { x: -36, y: yHind - 50 }
  ], true);
  ctx.fill();

  // Subtle scale arcs on mid-body
  ctx.strokeStyle = 'rgba(195, 65, 30, 0.22)';
  ctx.lineWidth = 1.8;
  const scalePositions = [
    { x: 4, y: yMid - 16 },
    { x: 4, y: yMid + 6 },
    { x: -12, y: yMid - 5 },
    { x: -12, y: yMid + 17 },
    { x: -26, y: yHind - 8 }
  ];
  for (let i = 0; i < scalePositions.length; i++) {
    ctx.beginPath();
    ctx.arc(scalePositions[i].x, scalePositions[i].y, 9, -Math.PI * 0.38, Math.PI * 0.38);
    ctx.stroke();
  }

  // Top-left glossy rim highlight along forehead & back
  ctx.strokeStyle = 'rgba(255, 248, 210, 0.55)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(64, yFore - 26);
  ctx.quadraticCurveTo(22, yEye - 46, -24, yMid - 40);
  ctx.stroke();

  ctx.restore();

  // Crisp outer body outline
  smoothPath(ctx, bodyPts, true);
  ctx.strokeStyle = outline;
  ctx.lineWidth = 3.0;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // --- 6. GILL COVER & CHEEK BLUSH ---
  // Gill curve
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(32, yEye - 14);
  ctx.quadraticCurveTo(22, yEye + 10, 32, yEye + 28);
  ctx.stroke();

  // Soft rosy cheek
  ctx.fillStyle = 'rgba(255, 110, 120, 0.38)';
  fillEllipse(ctx, 52, yEye + 14, 10, 6, 0.1);

  // --- 7. MOUTH (gentle breathing/smiling) ---
  const mouthOpen = 0.5 + 0.5 * Math.sin(breathPhase);
  const mx = 88;
  const my = yNose + 8;

  // Inner mouth cavity
  ctx.fillStyle = '#701e24';
  fillEllipse(ctx, mx - 1, my + mouthOpen * 1.5, 5.5, 2.2 + mouthOpen * 3.2, -0.15);

  // Cute upper & lower lip
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(mx - 8, my - 2);
  ctx.quadraticCurveTo(mx - 1, my - 4, mx + 5, my - 1);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(mx - 6, my + 3 + mouthOpen * 2.5);
  ctx.quadraticCurveTo(mx, my + 6 + mouthOpen * 3.2, mx + 5, my + 2 + mouthOpen * 1.5);
  ctx.stroke();

  // --- 8. EXPRESSIVE CARTOON EYE ---
  const ex = 55;
  const ey = yEye - 11;
  const er = 14.5;

  // Soft socket shading
  ctx.fillStyle = 'rgba(180, 60, 30, 0.25)';
  fillEllipse(ctx, ex - 1, ey + 1, er + 2.5, er + 2.5, 0);

  // Sclera (white)
  ctx.fillStyle = '#fffdf7';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(ex, ey, er, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Iris (rich ocean teal)
  ctx.fillStyle = '#185c73';
  ctx.beginPath();
  ctx.arc(ex + 2.8, ey - 0.5, er * 0.62, 0, Math.PI * 2);
  ctx.fill();

  // Pupil
  ctx.fillStyle = '#101c24';
  ctx.beginPath();
  ctx.arc(ex + 3.5, ey - 0.5, er * 0.36, 0, Math.PI * 2);
  ctx.fill();

  // Crisp specular highlights
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(ex + 0.5, ey - 4.8, 3.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(ex + 6.2, ey + 3.2, 1.7, 0, Math.PI * 2);
  ctx.fill();

  // Subtle upper eyelid brow accent
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(ex, ey, er + 3.5, -Math.PI * 0.78, -Math.PI * 0.25);
  ctx.stroke();

  // --- 9. NEAR-SIDE PECTORAL FIN (rowing/sculling cycle) ---
  const pectAngle = Math.sin(swimPhase - 1.0) * 0.34 + 0.12;
  const pectGrad = ctx.createLinearGradient(0, 0, -28, 16);
  pectGrad.addColorStop(0, '#ff7d3b');
  pectGrad.addColorStop(0.6, '#ffab47');
  pectGrad.addColorStop(1, '#ffe270');

  ctx.save();
  ctx.translate(22, yEye + 19);
  ctx.rotate(pectAngle);

  ctx.fillStyle = pectGrad;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 2.5;
  smoothPath(ctx, [
    { x: 2, y: -4 },
    { x: -18, y: -12 },
    { x: -34, y: -2 },
    { x: -30, y: 16 },
    { x: -12, y: 16 },
    { x: 4, y: 6 }
  ], true);
  ctx.fill();
  ctx.stroke();

  // Fin ray lines
  ctx.strokeStyle = 'rgba(180, 60, 25, 0.32)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(-2, 0);
  ctx.lineTo(-24, -4);
  ctx.moveTo(-2, 2);
  ctx.lineTo(-24, 7);
  ctx.stroke();

  ctx.restore();

  ctx.restore();
}
