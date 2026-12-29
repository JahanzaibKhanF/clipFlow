// cycle: 0.5
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrap01(v) {
  return ((v % 1) + 1) % 1;
}

function solve2BoneIK(rx, ry, tx, ty, l1, l2, dir) {
  const dx = tx - rx;
  const dy = ty - ry;
  const minD = Math.abs(l1 - l2) + 0.5;
  const maxD = l1 + l2 - 0.5;
  const d = clamp(Math.hypot(dx, dy), minD, maxD);
  const baseAngle = Math.atan2(dy, dx);
  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const angleA = Math.acos(cosA);
  const jAngle = baseAngle + dir * angleA;
  return {
    jx: rx + Math.cos(jAngle) * l1,
    jy: ry + Math.sin(jAngle) * l1,
    ex: rx + (dx / (Math.hypot(dx, dy) || 1)) * d,
    ey: ry + (dy / (Math.hypot(dx, dy) || 1)) * d
  };
}

function drawBackground(ctx, w, h, groundY) {
  // Soft late-afternoon sky
  const skyGrad = ctx.createLinearGradient(0, 0, 0, groundY);
  skyGrad.addColorStop(0, '#6a8f9f');
  skyGrad.addColorStop(0.55, '#a8c0c4');
  skyGrad.addColorStop(1, '#e8d7c5');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, groundY + 4);

  // Subtle warm sun glow on the upper left
  const sunGrad = ctx.createRadialGradient(130, 75, 10, 130, 75, 220);
  sunGrad.addColorStop(0, 'rgba(255, 245, 218, 0.45)');
  sunGrad.addColorStop(0.5, 'rgba(255, 232, 195, 0.15)');
  sunGrad.addColorStop(1, 'rgba(255, 232, 195, 0)');
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, w, groundY);

  // Distant low-contrast hills
  ctx.fillStyle = '#97ab9f';
  ctx.beginPath();
  ctx.moveTo(0, groundY);
  ctx.lineTo(0, 218);
  ctx.bezierCurveTo(110, 190, 220, 205, 340, 224);
  ctx.bezierCurveTo(450, 240, 540, 196, w, 212);
  ctx.lineTo(w, groundY);
  ctx.closePath();
  ctx.fill();

  // Closer muted ridge
  ctx.fillStyle = '#7e9682';
  ctx.beginPath();
  ctx.moveTo(0, groundY);
  ctx.lineTo(0, 242);
  ctx.bezierCurveTo(140, 230, 260, 250, 410, 236);
  ctx.bezierCurveTo(520, 225, 590, 244, w, 238);
  ctx.lineTo(w, groundY);
  ctx.closePath();
  ctx.fill();

  // Soft distant bush silhouettes along horizon
  ctx.fillStyle = '#6c856b';
  const bushes = [
    { x: 60, rx: 42, ry: 18 },
    { x: 105, rx: 30, ry: 14 },
    { x: 465, rx: 48, ry: 20 },
    { x: 520, rx: 34, ry: 15 },
    { x: 590, rx: 52, ry: 17 }
  ];
  for (let i = 0; i < bushes.length; i++) {
    const b = bushes[i];
    fillEllipse(ctx, b.x, groundY - 2, b.rx, b.ry, 0);
  }

  // Meadow ground plane
  const groundGrad = ctx.createLinearGradient(0, groundY - 4, 0, h);
  groundGrad.addColorStop(0, '#728b57');
  groundGrad.addColorStop(0.25, '#5c7545');
  groundGrad.addColorStop(1, '#445832');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, groundY - 2, w, h - groundY + 2);

  // Subtle horizon grass tufts
  ctx.fillStyle = '#657e4c';
  for (let gx = 12; gx < w; gx += 38) {
    const lean = ((gx * 7) % 11) - 5;
    const gh = 6 + ((gx * 3) % 5);
    ctx.beginPath();
    ctx.moveTo(gx - 3, groundY + 2);
    ctx.quadraticCurveTo(gx + lean * 0.5, groundY - gh, gx + lean, groundY - gh - 2);
    ctx.quadraticCurveTo(gx + lean * 0.3 + 2, groundY - gh * 0.5, gx + 3, groundY + 2);
    ctx.closePath();
    ctx.fill();
  }
}

function getPawState(p, startP, stanceDur, xFront, xBack, liftHeight, swingLead) {
  const rel = wrap01(p - startP);
  if (rel < stanceDur) {
    const s = rel / stanceDur;
    return {
      x: lerp(xFront, xBack, s),
      y: 0,
      lift: 0,
      inStance: true,
      s: s
    };
  }
  const f = (rel - stanceDur) / (1 - stanceDur);
  // Smooth swing arc: lift quickly, carry forward, descend cleanly
  const swingX = lerp(xBack, xFront, 0.5 - 0.5 * Math.cos(Math.PI * Math.pow(f, 0.92)));
  const arc = Math.sin(Math.PI * f);
  const y = -liftHeight * Math.pow(arc, 0.85);
  return {
    x: swingX + Math.sin(Math.PI * f) * swingLead,
    y: y,
    lift: -y / liftHeight,
    inStance: false,
    s: f
  };
}

function drawFrontLeg(ctx, shoulderX, shoulderY, paw, colors) {
  const wx = paw.x - 6 - paw.lift * 4;
  const wy = paw.y - 8 - paw.lift * 2;
  const ik = solve2BoneIK(shoulderX, shoulderY, wx, wy, 36, 34, 1);

  // Tapered organic front leg
  ctx.fillStyle = colors.coat;
  roundedLimb(ctx, shoulderX, shoulderY, ik.jx, ik.jy, 18);
  roundedLimb(ctx, ik.jx, ik.jy, ik.ex, ik.ey, 12);

  // Paw (cream sock + rounded toe pad)
  ctx.fillStyle = colors.paw;
  const pawAngle = paw.inStance ? 0.05 : lerp(0.35, -0.25, paw.s);
  roundedLimb(ctx, ik.ex, ik.ey, paw.x, paw.y - 3, 9.5);
  fillEllipse(ctx, paw.x + 2, paw.y - 3.5, 7.5, 4.8, pawAngle);

  // Subtle stripe on upper arm
  ctx.strokeStyle = colors.stripe;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(lerp(shoulderX, ik.jx, 0.25) - 4, lerp(shoulderY, ik.jy, 0.25));
  ctx.quadraticCurveTo(
    lerp(shoulderX, ik.jx, 0.35),
    lerp(shoulderY, ik.jy, 0.35) + 2,
    lerp(shoulderX, ik.jx, 0.45) + 5,
    lerp(shoulderY, ik.jy, 0.45) - 1
  );
  ctx.stroke();
}

function drawHindLeg(ctx, hipX, hipY, paw, colors) {
  const pushExt = paw.inStance && paw.s > 0.7 ? (paw.s - 0.7) / 0.3 : 0;
  const hx = paw.x - 13 + pushExt * 4 - paw.lift * 3;
  const hy = paw.y - 17 - pushExt * 4;
  const ik = solve2BoneIK(hipX, hipY, hx, hy, 37, 37, -1);

  // Muscular thigh + lower leg
  ctx.fillStyle = colors.coat;
  roundedLimb(ctx, hipX, hipY, ik.jx, ik.jy, 22);
  roundedLimb(ctx, ik.jx, ik.jy, ik.ex, ik.ey, 13);

  // Metatarsal & hind paw
  const footMidX = lerp(ik.ex, paw.x, 0.55);
  const footMidY = lerp(ik.ey, paw.y - 3, 0.55);
  roundedLimb(ctx, ik.ex, ik.ey, footMidX, footMidY, 10);

  ctx.fillStyle = colors.paw;
  roundedLimb(ctx, footMidX, footMidY, paw.x, paw.y - 3, 9.5);
  const pawAngle = paw.inStance ? 0.05 : lerp(0.4, -0.2, paw.s);
  fillEllipse(ctx, paw.x + 2, paw.y - 3.5, 7.8, 4.8, pawAngle);

  // Subtle thigh stripe
  ctx.strokeStyle = colors.stripe;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(lerp(hipX, ik.jx, 0.3) - 6, lerp(hipY, ik.jy, 0.3) - 2);
  ctx.quadraticCurveTo(
    lerp(hipX, ik.jx, 0.4),
    lerp(hipY, ik.jy, 0.4) + 2,
    lerp(hipX, ik.jx, 0.52) + 5,
    lerp(hipY, ik.jy, 0.52) - 1
  );
  ctx.stroke();
}

function drawTail(ctx, hipX, hipY, p, colors) {
  const segs = 6;
  const segLen = 17;
  const pts = [{ x: hipX - 8, y: hipY - 6 }];
  for (let i = 1; i <= segs; i++) {
    const wave = Math.sin((p - i * 0.11) * Math.PI * 2);
    const angle = -2.65 + wave * (0.22 + i * 0.05) + i * 0.06;
    const prev = pts[i - 1];
    pts.push({
      x: prev.x + Math.cos(angle) * segLen,
      y: prev.y + Math.sin(angle) * segLen
    });
  }

  // Draw tapered segments from base to tip
  for (let i = 0; i < segs; i++) {
    const width = lerp(13, 6.5, i / segs);
    ctx.fillStyle = i % 2 === 1 && i < segs - 1 ? colors.tailRing : colors.tailBase;
    roundedLimb(ctx, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, width);
  }
  // Cream tail tip
  ctx.fillStyle = colors.cream;
  fillEllipse(ctx, pts[segs].x, pts[segs].y, 4.2, 3.6, 0);
}

function drawCat(ctx, p) {
  const farColors = {
    coat: '#ad5119',
    paw: '#d9c5aa',
    stripe: '#7d330c'
  };
  const nearColors = {
    coat: '#dc7429',
    paw: '#f7e6cf',
    stripe: '#9c4012'
  };
  const tailColors = {
    tailBase: '#cf6821',
    tailRing: '#993e12',
    cream: '#f7e6cf'
  };

  // Spine flexion and vertical bob
  const flex = Math.cos((p - 0.56) * Math.PI * 2); // +1 gathered, -1 extended
  const pitch = Math.sin((p - 0.10) * Math.PI * 2);
  const bodyBaseY = -71 - 6.5 * Math.cos((p - 0.08) * Math.PI * 2) - 2 * Math.cos((p - 0.58) * Math.PI * 4);

  const shoulderX = 38 - flex * 9;
  const shoulderY = bodyBaseY + pitch * 4.5 - flex * 3;
  const hipX = -38 + flex * 9;
  const hipY = bodyBaseY - pitch * 4.5 - flex * 2;

  // Paw trajectories (no-slip stance sweep matched to world velocity)
  const farHind = getPawState(p, 0.62, 0.32, -8, -48, 22, 4);
  const nearHind = getPawState(p, 0.70, 0.32, -4, -44, 24, 4);
  const farFront = getPawState(p, 0.16, 0.32, 60, 20, 21, 5);
  const nearFront = getPawState(p, 0.24, 0.32, 64, 24, 23, 5);

  // 1. Far-side limbs & tail (behind torso)
  drawTail(ctx, hipX, hipY, p, tailColors);
  drawHindLeg(ctx, hipX + 2, hipY + 2, farHind, farColors);
  drawFrontLeg(ctx, shoulderX + 2, shoulderY + 3, farFront, farColors);

  // 2. Torso & Neck (smooth organic silhouette)
  const midBackX = (shoulderX + hipX) * 0.5;
  const midBackY = (shoulderY + hipY) * 0.5 - 14 - flex * 11;
  const midBellyY = (shoulderY + hipY) * 0.5 + 16 - flex * 3;

  // Head stays level and stabilized while body bounds
  const headX = shoulderX + 28 + flex * 2;
  const headY = shoulderY - 19 - pitch * 2.5;

  const torsoGrad = ctx.createLinearGradient(0, midBackY - 10, 0, midBellyY + 10);
  torsoGrad.addColorStop(0, '#eb8b3c');
  torsoGrad.addColorStop(0.55, '#dc7429');
  torsoGrad.addColorStop(1, '#ba571a');

  ctx.fillStyle = torsoGrad;
  ctx.beginPath();
  // Start at top of neck/withers
  ctx.moveTo(headX - 8, headY - 8);
  ctx.bezierCurveTo(
    shoulderX + 6, shoulderY - 22,
    midBackX + 12, midBackY - 2,
    midBackX, midBackY
  );
  ctx.bezierCurveTo(
    midBackX - 18, midBackY + 1,
    hipX + 10, hipY - 18,
    hipX - 12, hipY - 8
  );
  // Rump curve
  ctx.bezierCurveTo(
    hipX - 24, hipY + 2,
    hipX - 20, hipY + 20,
    hipX - 4, hipY + 18
  );
  // Belly curve
  ctx.bezierCurveTo(
    midBackX - 10, midBellyY + 4,
    midBackX + 16, midBellyY,
    shoulderX + 10, shoulderY + 17
  );
  // Chest to throat
  ctx.bezierCurveTo(
    shoulderX + 24, shoulderY + 10,
    headX - 2, headY + 14,
    headX - 10, headY + 6
  );
  ctx.closePath();
  ctx.fill();

  // Cream chest & belly highlight
  ctx.fillStyle = '#f7e6cf';
  ctx.beginPath();
  ctx.moveTo(headX - 6, headY + 10);
  ctx.bezierCurveTo(
    shoulderX + 20, shoulderY + 11,
    shoulderX + 12, shoulderY + 18,
    midBackX + 10, midBellyY + 1
  );
  ctx.bezierCurveTo(
    midBackX - 6, midBellyY + 3,
    hipX + 10, hipY + 16,
    hipX + 2, hipY + 15
  );
  ctx.bezierCurveTo(
    midBackX, midBellyY - 4,
    shoulderX + 8, shoulderY + 8,
    headX - 10, headY + 4
  );
  ctx.closePath();
  ctx.fill();

  // Tabby back stripes
  ctx.strokeStyle = '#9c4012';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (let i = -2; i <= 2; i++) {
    const sx = midBackX + i * 13;
    const sy = lerp(midBackY + 3, (shoulderY + hipY) * 0.5 - 6, Math.abs(i) * 0.25);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(sx - 3, sy + 9, sx - 1, sy + 18);
    ctx.stroke();
  }

  // 3. Head, Ears, Face
  // Far ear
  ctx.fillStyle = '#ad5119';
  ctx.beginPath();
  ctx.moveTo(headX - 2, headY - 12);
  ctx.quadraticCurveTo(headX + 4, headY - 30, headX + 8, headY - 31);
  ctx.quadraticCurveTo(headX + 11, headY - 22, headX + 10, headY - 11);
  ctx.closePath();
  ctx.fill();

  // Head base
  const headGrad = ctx.createRadialGradient(headX + 2, headY - 5, 3, headX + 2, headY, 22);
  headGrad.addColorStop(0, '#f09748');
  headGrad.addColorStop(0.7, '#dc7429');
  headGrad.addColorStop(1, '#bd591b');
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.moveTo(headX - 15, headY - 4);
  ctx.bezierCurveTo(headX - 14, headY - 17, headX + 4, headY - 18, headX + 13, headY - 9);
  // Forehead to muzzle bridge
  ctx.bezierCurveTo(headX + 20, headY - 4, headX + 25, headY - 2, headX + 24, headY + 4);
  // Chin & jaw
  ctx.bezierCurveTo(headX + 21, headY + 11, headX + 10, headY + 13, headX - 4, headY + 12);
  ctx.bezierCurveTo(headX - 13, headY + 10, headX - 16, headY + 3, headX - 15, headY - 4);
  ctx.closePath();
  ctx.fill();

  // Cream muzzle & chin
  ctx.fillStyle = '#f7e6cf';
  fillEllipse(ctx, headX + 16, headY + 5.5, 7.5, 5, -0.1);

  // Near ear
  ctx.fillStyle = '#dc7429';
  ctx.beginPath();
  ctx.moveTo(headX - 11, headY - 10);
  ctx.quadraticCurveTo(headX - 9, headY - 31, headX - 3, headY - 32);
  ctx.quadraticCurveTo(headX + 3, headY - 22, headX + 3, headY - 11);
  ctx.closePath();
  ctx.fill();

  // Inner ear pink
  ctx.fillStyle = '#e8a298';
  ctx.beginPath();
  ctx.moveTo(headX - 8, headY - 12);
  ctx.quadraticCurveTo(headX - 6, headY - 26, headX - 3, headY - 26);
  ctx.quadraticCurveTo(headX, headY - 19, headX, headY - 12);
  ctx.closePath();
  ctx.fill();

  // Eye (focused forward)
  ctx.fillStyle = '#92bf49';
  fillEllipse(ctx, headX + 9, headY - 3, 4.2, 3.2, -0.12);
  ctx.fillStyle = '#1d1b18';
  fillEllipse(ctx, headX + 9.5, headY - 3, 1.5, 2.7, 0);
  ctx.fillStyle = '#ffffff';
  fillEllipse(ctx, headX + 8.3, headY - 4.1, 1.0, 1.0, 0);

  // Pink nose
  ctx.fillStyle = '#e07a7a';
  fillEllipse(ctx, headX + 22.5, headY + 2, 2.3, 1.8, 0.2);

  // Forehead tabby mark
  ctx.strokeStyle = '#9c4012';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(headX - 2, headY - 11);
  ctx.lineTo(headX + 5, headY - 8);
  ctx.moveTo(headX + 1, headY - 13);
  ctx.lineTo(headX + 7, headY - 10);
  ctx.stroke();

  // Whiskers streaming back
  ctx.strokeStyle = 'rgba(250, 240, 225, 0.85)';
  ctx.lineWidth = 1.2;
  for (let wIdx = -1; wIdx <= 1; wIdx++) {
    ctx.beginPath();
    ctx.moveTo(headX + 16, headY + 5 + wIdx * 1.6);
    ctx.quadraticCurveTo(
      headX + 4,
      headY + 4 + wIdx * 3.5,
      headX - 8,
      headY + 6 + wIdx * 5
    );
    ctx.stroke();
  }

  // 4. Near-side limbs (in front of torso)
  drawHindLeg(ctx, hipX, hipY, nearHind, nearColors);
  drawFrontLeg(ctx, shoulderX, shoulderY, nearFront, nearColors);
}

function draw(ctx, t, w, h) {
  const groundY = 278;
  drawBackground(ctx, w, h, groundY);

  // Cat travels smoothly from off-screen left to off-screen right over 3s
  const u = t / 3;
  const catX = -150 + u * 940;
  const scale = 1.25;
  const p = phase(t, 0.5);

  // Soft contact shadow on the ground beneath the cat
  const flex = Math.cos((p - 0.56) * Math.PI * 2);
  const flightHeight = 0.5 + 0.5 * Math.cos((p - 0.08) * Math.PI * 2);
  const shadowRx = (74 - flex * 12) * scale;
  const shadowRy = lerp(11, 7, flightHeight);
  ctx.fillStyle = `rgba(34, 46, 24, ${lerp(0.36, 0.18, flightHeight).toFixed(3)})`;
  fillEllipse(ctx, catX, groundY + 2, shadowRx, shadowRy, 0);

  // Draw cat in its own scaled coordinate system anchored at groundY
  ctx.save();
  ctx.translate(catX, groundY);
  ctx.scale(scale, scale);
  drawCat(ctx, p);
  ctx.restore();
}
