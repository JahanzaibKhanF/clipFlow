// cycle: 1.5

function draw(ctx, t, w, h) {
  const TAU = Math.PI * 2;
  const p1 = phase(t, 1.5);
  const p2 = phase(t, 3);
  const a1 = p1 * TAU;
  const a2 = p2 * TAU;

  drawBackdrop(ctx, w, h, a2);
  drawSeabed(ctx, w, h, a2);
  drawPlankton(ctx, w, h, p2);

  // Fish placement: centered slightly left so the glowing lure has breathing room
  const bobY = Math.sin(a1) * 7 + Math.sin(a2) * 3;
  const bobX = Math.cos(a2) * 5;
  const tilt = Math.sin(a1 - 0.5) * 0.045;

  ctx.save();
  ctx.translate(w * 0.47 + bobX, h * 0.54 + bobY);
  ctx.rotate(tilt);
  ctx.scale(1.02, 1.02);
  drawAnglerFish(ctx, a1, a2);
  ctx.restore();
}

function drawBackdrop(ctx, w, h, a2) {
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#090b1e');
  bg.addColorStop(0.55, '#171538');
  bg.addColorStop(1, '#241a40');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Soft distant twilight shafts from upper left
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const sway = Math.sin(a2 + i * 1.4) * 14;
    const x0 = 90 + i * 170 + sway;
    const ray = ctx.createLinearGradient(x0, 0, x0 + 90, h * 0.85);
    ray.addColorStop(0, 'rgba(110, 130, 220, 0.06)');
    ray.addColorStop(1, 'rgba(110, 130, 220, 0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(x0 - 25, 0);
    ctx.lineTo(x0 + 45, 0);
    ctx.lineTo(x0 + 160, h);
    ctx.lineTo(x0 + 20, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawSeabed(ctx, w, h, a2) {
  // Distant low-contrast deep-sea ridge
  ctx.fillStyle = '#12102b';
  smoothPath(ctx, [
    { x: -20, y: h + 10 },
    { x: -20, y: h - 55 },
    { x: 110, y: h - 72 },
    { x: 240, y: h - 46 },
    { x: 390, y: h - 68 },
    { x: 540, y: h - 48 },
    { x: w + 20, y: h - 62 },
    { x: w + 20, y: h + 10 }
  ], true);
  ctx.fill();

  // Gentle swaying deep-sea kelp/fronds in silhouette
  const fronds = [
    { x: 68, h: 95, w: 14, ph: 0.2 },
    { x: 96, h: 68, w: 11, ph: 1.1 },
    { x: 555, h: 105, w: 15, ph: 2.3 },
    { x: 586, h: 74, w: 11, ph: 0.7 }
  ];
  ctx.fillStyle = '#19163a';
  for (let i = 0; i < fronds.length; i++) {
    const f = fronds[i];
    const sw1 = Math.sin(a2 + f.ph) * 8;
    const sw2 = Math.sin(a2 + f.ph - 0.8) * 14;
    smoothPath(ctx, [
      { x: f.x - f.w * 0.5, y: h },
      { x: f.x - f.w * 0.35 + sw1 * 0.5, y: h - f.h * 0.5 },
      { x: f.x + sw2, y: h - f.h },
      { x: f.x + f.w * 0.35 + sw1 * 0.5, y: h - f.h * 0.5 },
      { x: f.x + f.w * 0.5, y: h }
    ], true);
    ctx.fill();
  }

  // Foreground dark trench floor
  ctx.fillStyle = '#0e0c22';
  smoothPath(ctx, [
    { x: -20, y: h + 10 },
    { x: -20, y: h - 26 },
    { x: 160, y: h - 38 },
    { x: 350, y: h - 22 },
    { x: 520, y: h - 34 },
    { x: w + 20, y: h - 20 },
    { x: w + 20, y: h + 10 }
  ], true);
  ctx.fill();
}

function drawPlankton(ctx, w, h, p2) {
  const TAU = Math.PI * 2;
  const motes = [
    { x: 0.14, y: 0.24, r: 2.1, ph: 0.0, warm: false },
    { x: 0.28, y: 0.72, r: 1.6, ph: 0.3, warm: true },
    { x: 0.42, y: 0.18, r: 1.8, ph: 0.6, warm: false },
    { x: 0.66, y: 0.22, r: 2.4, ph: 0.15, warm: true },
    { x: 0.82, y: 0.38, r: 1.7, ph: 0.45, warm: false },
    { x: 0.76, y: 0.76, r: 2.0, ph: 0.8, warm: true },
    { x: 0.90, y: 0.62, r: 1.5, ph: 0.25, warm: false },
    { x: 0.18, y: 0.48, r: 1.4, ph: 0.7, warm: false }
  ];
  for (let i = 0; i < motes.length; i++) {
    const m = motes[i];
    const ang = (p2 + m.ph) * TAU;
    const mx = m.x * w + Math.cos(ang) * 10;
    const my = m.y * h + Math.sin(ang) * 8;
    const alpha = 0.25 + 0.2 * Math.sin(ang * 2);
    ctx.fillStyle = m.warm
      ? `rgba(255, 205, 110, ${alpha})`
      : `rgba(140, 195, 255, ${alpha * 0.85})`;
    fillEllipse(ctx, mx, my, m.r, m.r, 0);
  }
}

function drawAnglerFish(ctx, a1, a2) {
  const tailSway1 = Math.sin(a1 - 0.9) * 8;
  const tailSway2 = Math.sin(a1 - 1.7) * 19;
  const dorsalSway = Math.sin(a1 - 1.1) * 5;

  // 1. Far pectoral fin (opposite phase, darker tone)
  drawPectoralFin(ctx, 14, 24, a1 + Math.PI, true);

  // 2. Mouth interior (behind teeth & body notch)
  ctx.fillStyle = '#220926';
  smoothPath(ctx, [
    { x: 30, y: 2 },
    { x: 68, y: -10 },
    { x: 81, y: 15 },
    { x: 52, y: 20 },
    { x: 30, y: 10 }
  ], true);
  ctx.fill();

  // Tongue inside mouth
  ctx.fillStyle = '#9c3762';
  fillEllipse(ctx, 56, 12, 14, 6, 0.12);

  // 3. Tail fin (articulated from peduncle)
  drawTailFin(ctx, tailSway1, tailSway2);

  // 4. Dorsal fin (emerging from upper back)
  drawDorsalFin(ctx, dorsalSway);

  // 5. Main body & jutting jaw silhouette
  const bodyGrad = ctx.createLinearGradient(-40, -64, 55, 66);
  bodyGrad.addColorStop(0, '#964282');
  bodyGrad.addColorStop(0.5, '#682764');
  bodyGrad.addColorStop(1, '#391343');

  ctx.fillStyle = bodyGrad;
  smoothPath(ctx, [
    { x: -64, y: -14 + tailSway1 * 0.45 },
    { x: -44, y: -44 },
    { x: -4, y: -58 },
    { x: 34, y: -48 },
    { x: 58, y: -28 },
    { x: 71, y: -10 },
    { x: 52, y: -1 },
    { x: 34, y: 4 },
    { x: 56, y: 11 },
    { x: 83, y: 14 },
    { x: 80, y: 35 },
    { x: 50, y: 55 },
    { x: 6, y: 63 },
    { x: -38, y: 52 },
    { x: -64, y: 16 + tailSway1 * 0.45 }
  ], true);
  ctx.fill();

  // Soft rose-coral belly tone
  ctx.save();
  ctx.clip();
  const bellyGrad = ctx.createRadialGradient(28, 46, 8, 22, 42, 68);
  bellyGrad.addColorStop(0, 'rgba(232, 122, 146, 0.55)');
  bellyGrad.addColorStop(1, 'rgba(232, 122, 146, 0)');
  ctx.fillStyle = bellyGrad;
  fillEllipse(ctx, 20, 44, 65, 34, -0.1);

  // Cool moonlight rim along top of back
  ctx.strokeStyle = 'rgba(175, 205, 255, 0.28)';
  ctx.lineWidth = 4;
  smoothPath(ctx, [
    { x: -52, y: -32 },
    { x: -12, y: -54 },
    { x: 32, y: -46 }
  ], false);
  ctx.stroke();

  // Warm golden rim light on face & chin from the glowing lure
  const faceGlow = ctx.createRadialGradient(84, -18, 4, 64, -4, 64);
  faceGlow.addColorStop(0, 'rgba(255, 208, 110, 0.45)');
  faceGlow.addColorStop(1, 'rgba(255, 208, 110, 0)');
  ctx.fillStyle = faceGlow;
  fillEllipse(ctx, 64, -2, 50, 56, 0);

  // Subtle cartoon spots on flank
  ctx.fillStyle = 'rgba(42, 12, 48, 0.35)';
  fillEllipse(ctx, -20, -24, 9, 7, -0.2);
  fillEllipse(ctx, -36, -12, 6, 5, 0.1);
  fillEllipse(ctx, -8, -36, 5, 4, 0);
  ctx.restore();

  // Subtle gill curve
  ctx.strokeStyle = 'rgba(45, 13, 52, 0.65)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  smoothPath(ctx, [
    { x: 16, y: -4 },
    { x: 12, y: 12 },
    { x: 18, y: 26 }
  ], false);
  ctx.stroke();

  // 6. Cartoon teeth (poking into open mouth silhouette)
  drawTooth(ctx, 74, 15, 67, -1, 80, 15);
  drawTooth(ctx, 59, 12, 55, 1, 65, 13);
  drawTooth(ctx, 63, -8, 59, 1, 68, -9);

  // 7. Expressive cartoon eye
  drawEye(ctx, 44, -21);

  // 8. Near pectoral fin (overlapping flank)
  drawPectoralFin(ctx, 0, 26, a1, false);

  // 9. Illicium (fishing rod stalk) & glowing Esca (lure)
  drawLure(ctx, a1, a2);
}

function drawTailFin(ctx, sway1, sway2) {
  const finGrad = ctx.createLinearGradient(-62, 0, -138, 0);
  finGrad.addColorStop(0, '#782e6c');
  finGrad.addColorStop(1, '#d96b8c');

  ctx.fillStyle = finGrad;
  smoothPath(ctx, [
    { x: -60, y: -12 + sway1 * 0.4 },
    { x: -92, y: -32 + sway1 * 0.8 },
    { x: -134, y: -42 + sway2 },
    { x: -120, y: -10 + sway2 * 0.85 },
    { x: -128, y: 6 + sway2 * 0.85 },
    { x: -130, y: 38 + sway2 },
    { x: -90, y: 30 + sway1 * 0.8 },
    { x: -60, y: 12 + sway1 * 0.4 }
  ], true);
  ctx.fill();

  // Soft fin rays
  ctx.strokeStyle = 'rgba(255, 190, 210, 0.35)';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  const rays = [-24, -4, 18];
  for (let i = 0; i < rays.length; i++) {
    smoothPath(ctx, [
      { x: -66, y: rays[i] * 0.3 + sway1 * 0.45 },
      { x: -96, y: rays[i] * 0.8 + sway1 * 0.8 },
      { x: -120, y: rays[i] + sway2 * 0.9 }
    ], false);
    ctx.stroke();
  }
}

function drawDorsalFin(ctx, sway) {
  const finGrad = ctx.createLinearGradient(-30, -45, -52, -84);
  finGrad.addColorStop(0, '#6a2662');
  finGrad.addColorStop(1, '#d6688a');

  ctx.fillStyle = finGrad;
  smoothPath(ctx, [
    { x: -14, y: -46 },
    { x: -24, y: -76 + sway * 0.6 },
    { x: -40, y: -64 + sway * 0.8 },
    { x: -58, y: -72 + sway },
    { x: -56, y: -34 }
  ], true);
  ctx.fill();
}

function drawPectoralFin(ctx, ox, oy, ang, isFar) {
  const paddle = Math.sin(ang - 0.4) * 0.32;
  const fan = Math.cos(ang - 0.4) * 4;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.rotate(paddle);

  if (isFar) {
    ctx.fillStyle = '#4c1a4e';
  } else {
    const fg = ctx.createLinearGradient(0, 0, -34, 18);
    fg.addColorStop(0, '#8d3976');
    fg.addColorStop(1, '#e6839e');
    ctx.fillStyle = fg;
  }

  smoothPath(ctx, [
    { x: 4, y: -4 },
    { x: -16, y: -10 + fan * 0.3 },
    { x: -34, y: 2 + fan },
    { x: -30, y: 22 + fan },
    { x: -12, y: 18 + fan * 0.4 },
    { x: 4, y: 8 }
  ], true);
  ctx.fill();

  if (!isFar) {
    ctx.strokeStyle = 'rgba(255, 200, 215, 0.35)';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    smoothPath(ctx, [
      { x: -4, y: 2 },
      { x: -24, y: 10 + fan * 0.8 }
    ], false);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTooth(ctx, x1, y1, tipX, tipY, x2, y2) {
  ctx.fillStyle = '#fff0d1';
  smoothPath(ctx, [
    { x: x1, y: y1 },
    { x: tipX, y: tipY },
    { x: x2, y: y2 }
  ], true);
  ctx.fill();
}

function drawEye(ctx, cx, cy) {
  // Subtle eye socket shadow
  ctx.fillStyle = 'rgba(38, 11, 44, 0.5)';
  fillEllipse(ctx, cx - 1, cy + 1, 16, 15, 0);

  // Warm golden sclera/iris
  const eyeGrad = ctx.createRadialGradient(cx + 4, cy - 3, 2, cx, cy, 14);
  eyeGrad.addColorStop(0, '#fff4b8');
  eyeGrad.addColorStop(0.55, '#ffbe4d');
  eyeGrad.addColorStop(1, '#d97228');
  ctx.fillStyle = eyeGrad;
  fillEllipse(ctx, cx, cy, 13.5, 13.5, 0);

  // Pupil looking forward toward the lure
  ctx.fillStyle = '#1b0b24';
  fillEllipse(ctx, cx + 4, cy - 1, 6.2, 7.2, 0);

  // Crisp specular highlights
  ctx.fillStyle = '#ffffff';
  fillEllipse(ctx, cx + 6, cy - 5, 2.8, 2.8, 0);
  fillEllipse(ctx, cx + 1, cy + 4, 1.3, 1.3, 0);

  // Expressive upper eyelid brow
  ctx.strokeStyle = '#3b1446';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  smoothPath(ctx, [
    { x: cx - 13, y: cy - 5 },
    { x: cx, y: cy - 14 },
    { x: cx + 13, y: cy - 6 }
  ], false);
  ctx.stroke();
}

function drawLure(ctx, a1, a2) {
  // 3-joint articulated stalk with phase lag for springy follow-through
  const j0 = { x: 30, y: -45 };
  const j1 = { x: 76, y: -96 + Math.sin(a1 - 0.5) * 5 };
  const j2 = { x: 122, y: -70 + Math.sin(a1 - 1.2) * 9 };
  const bulb = {
    x: 128 + Math.sin(a1 - 1.8) * 5,
    y: -36 + Math.sin(a1 - 1.5) * 9
  };

  // Stalk shadow/thickness
  ctx.strokeStyle = '#4a1b4d';
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  smoothPath(ctx, [j0, j1, j2], false);
  ctx.stroke();

  // Stalk highlight
  ctx.strokeStyle = '#b45a93';
  ctx.lineWidth = 3.5;
  smoothPath(ctx, [j0, j1, j2], false);
  ctx.stroke();

  // Thin filament from stalk tip to glowing bulb
  ctx.strokeStyle = '#e89cb8';
  ctx.lineWidth = 2;
  smoothPath(ctx, [j2, bulb], false);
  ctx.stroke();

  // Pulsing bioluminescent halo
  const pulse = 1 + Math.sin(a2) * 0.08;
  const halo = ctx.createRadialGradient(
    bulb.x, bulb.y, 4,
    bulb.x, bulb.y, 58 * pulse
  );
  halo.addColorStop(0, 'rgba(255, 240, 170, 0.75)');
  halo.addColorStop(0.35, 'rgba(255, 185, 65, 0.32)');
  halo.addColorStop(1, 'rgba(255, 150, 40, 0)');
  ctx.fillStyle = halo;
  fillEllipse(ctx, bulb.x, bulb.y, 58 * pulse, 58 * pulse, 0);

  // Teardrop bulb (esca)
  const bulbGrad = ctx.createRadialGradient(
    bulb.x - 2, bulb.y - 2, 1,
    bulb.x, bulb.y + 2, 11
  );
  bulbGrad.addColorStop(0, '#ffffff');
  bulbGrad.addColorStop(0.45, '#ffe680');
  bulbGrad.addColorStop(1, '#ff9f1c');
  ctx.fillStyle = bulbGrad;
  fillEllipse(ctx, bulb.x, bulb.y + 2, 8.5, 10.5, 0);
}
