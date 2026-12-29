// cycle: 0.6

const CYCLE = 0.6;
const GROUND_Y = 296;
const ROOF_TILE_W = 120;
const ROOF_SCROLL_TOTAL = ROOF_TILE_W * 8; // 960px per 3s loop (320px/s)

function solve2BoneIK(rx, ry, tx, ty, L1, L2, bendDir) {
  let dx = tx - rx;
  let dy = ty - ry;
  let dist = Math.hypot(dx, dy);
  const maxD = L1 + L2 - 0.5;
  const minD = Math.abs(L1 - L2) + 0.5;
  if (dist > maxD) dist = maxD;
  if (dist < minD) dist = minD;

  const baseAngle = Math.atan2(dy, dx);
  const cosA = (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist);
  const clampedCos = Math.max(-1, Math.min(1, cosA));
  const bendAngle = Math.acos(clampedCos);
  const jointAngle = baseAngle + bendDir * bendAngle;

  const jx = rx + Math.cos(jointAngle) * L1;
  const jy = ry + Math.sin(jointAngle) * L1;
  const scale = dist / (Math.hypot(dx, dy) || 1);
  return {
    jx,
    jy,
    ex: rx + dx * scale,
    ey: ry + dy * scale
  };
}

function drawTaperedLimb(ctx, nodes, color, rimColor) {
  const n = nodes.length;
  const leftPts = [];
  const rightPts = [];

  for (let i = 0; i < n; i++) {
    const prev = nodes[Math.max(0, i - 1)];
    const next = nodes[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    const nx = -ty;
    const ny = tx;

    leftPts.push({ x: nodes[i].x + nx * nodes[i].r, y: nodes[i].y + ny * nodes[i].r });
    rightPts.push({ x: nodes[i].x - nx * nodes[i].r, y: nodes[i].y - ny * nodes[i].r });
  }

  // Rounded paw tip
  const last = nodes[n - 1];
  const prev = nodes[n - 2];
  let tipTx = last.x - prev.x;
  let tipTy = last.y - prev.y;
  const tipLen = Math.hypot(tipTx, tipTy) || 1;
  tipTx /= tipLen;
  tipTy /= tipLen;

  const contour = [
    ...leftPts,
    { x: last.x + tipTx * last.r * 1.15, y: last.y + tipTy * last.r * 1.15 },
    ...rightPts.reverse()
  ];

  smoothPath(ctx, contour, true);
  ctx.fillStyle = color;
  ctx.fill();

  if (rimColor) {
    ctx.save();
    smoothPath(ctx, leftPts, false);
    ctx.strokeStyle = rimColor;
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }
}

function computePawTarget(u, baseX, reachFwd, reachBack, liftH, isFront) {
  // Stance phase: u in [0, 0.30)
  // Swing phase: u in [0.30, 1.0)
  if (u < 0.30) {
    const s = u / 0.30;
    const px = baseX + reachFwd - (reachFwd + reachBack) * s;
    return { x: px, y: 0, onGround: true, s };
  } else {
    const s = (u - 0.30) / 0.70;
    const ease = 0.5 - 0.5 * Math.cos(Math.PI * s);
    const px = baseX - reachBack + (reachFwd + reachBack) * ease;
    const arc = Math.sin(Math.PI * Math.pow(s, isFront ? 0.85 : 0.9));
    const py = -liftH * arc;
    return { x: px, y: py, onGround: false, s };
  }
}

function drawBackground(ctx, t, w, h) {
  // Dusk sky gradient: deep twilight plum -> dusty rose -> warm apricot glow
  const skyGrad = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
  skyGrad.addColorStop(0.0, '#2d263b');
  skyGrad.addColorStop(0.45, '#6a485e');
  skyGrad.addColorStop(0.82, '#c87364');
  skyGrad.addColorStop(1.0, '#e8a272');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, GROUND_Y);

  // Subtle stars in upper sky
  const stars = [
    { x: 64, y: 38, r: 1.2 },
    { x: 142, y: 62, r: 1.5 },
    { x: 230, y: 28, r: 1.0 },
    { x: 345, y: 48, r: 1.3 },
    { x: 412, y: 24, r: 1.1 },
    { x: 585, y: 44, r: 1.4 }
  ];
  for (let i = 0; i < stars.length; i++) {
    const st = stars[i];
    const twinkle = 0.45 + 0.45 * Math.sin(2 * Math.PI * (t / 3 + i * 0.17));
    ctx.fillStyle = `rgba(255, 240, 220, ${twinkle.toFixed(2)})`;
    fillEllipse(ctx, st.x, st.y, st.r, st.r, 0);
  }

  // Large pale moon with soft halo
  const moonX = 505;
  const moonY = 92;
  const haloGrad = ctx.createRadialGradient(moonX, moonY, 22, moonX, moonY, 96);
  haloGrad.addColorStop(0, 'rgba(255, 236, 200, 0.32)');
  haloGrad.addColorStop(0.5, 'rgba(244, 185, 145, 0.10)');
  haloGrad.addColorStop(1, 'rgba(244, 185, 145, 0)');
  ctx.fillStyle = haloGrad;
  fillEllipse(ctx, moonX, moonY, 96, 96, 0);

  ctx.fillStyle = '#fbe9c9';
  fillEllipse(ctx, moonX, moonY, 34, 34, 0);

  // Wispy dusk clouds drifting slowly (160px tile, 160px per 3s)
  const cloudShift = (t / 3) * 160;
  ctx.fillStyle = 'rgba(245, 178, 138, 0.16)';
  for (let rep = -1; rep < 5; rep++) {
    const cx = rep * 160 - cloudShift;
    fillEllipse(ctx, cx + 60, 142, 58, 10, -0.03);
    fillEllipse(ctx, cx + 115, 168, 42, 7, 0.02);
  }

  // Far city/rooftop silhouette layer (320px tile, 320px per 3s)
  const farShift = (t / 3) * 320;
  ctx.fillStyle = '#4e3b50';
  for (let rep = 0; rep < 3; rep++) {
    const bx = rep * 320 - farShift;
    ctx.beginPath();
    ctx.moveTo(bx, GROUND_Y);
    ctx.lineTo(bx, 238);
    ctx.lineTo(bx + 54, 238);
    ctx.lineTo(bx + 78, 210);
    ctx.lineTo(bx + 104, 238);
    ctx.lineTo(bx + 138, 238);
    ctx.lineTo(bx + 138, 224);
    ctx.lineTo(bx + 154, 224);
    ctx.lineTo(bx + 154, 245);
    ctx.lineTo(bx + 215, 245);
    ctx.lineTo(bx + 245, 218);
    ctx.lineTo(bx + 278, 245);
    ctx.lineTo(bx + 320, 245);
    ctx.lineTo(bx + 320, GROUND_Y);
    ctx.closePath();
    ctx.fill();
  }

  // Midground rooftop ridges & chimneys (320px tile, 480px? No, 320*2 = 640px per 3s)
  const midShift = (t / 3) * 640;
  ctx.fillStyle = '#382a3b';
  for (let rep = 0; rep < 4; rep++) {
    const mx = rep * 320 - (midShift % 320);
    ctx.beginPath();
    ctx.moveTo(mx, GROUND_Y);
    ctx.lineTo(mx, 262);
    ctx.lineTo(mx + 38, 262);
    ctx.lineTo(mx + 38, 235);
    ctx.lineTo(mx + 56, 235);
    ctx.lineTo(mx + 56, 255);
    ctx.lineTo(mx + 120, 255);
    ctx.lineTo(mx + 155, 232);
    ctx.lineTo(mx + 190, 255);
    ctx.lineTo(mx + 255, 255);
    ctx.lineTo(mx + 255, 240);
    ctx.lineTo(mx + 268, 240);
    ctx.lineTo(mx + 268, 262);
    ctx.lineTo(mx + 320, 262);
    ctx.lineTo(mx + 320, GROUND_Y);
    ctx.closePath();
    ctx.fill();
  }
}

function drawForegroundRoof(ctx, t, w, h) {
  const roofShift = ((t / 3) * ROOF_SCROLL_TOTAL) % ROOF_TILE_W;

  // Main dark rooftop mass
  ctx.fillStyle = '#241b25';
  ctx.fillRect(0, GROUND_Y, w, h - GROUND_Y);

  // Warm moonlight bevel along the top coping edge
  ctx.fillStyle = '#4a3742';
  ctx.fillRect(0, GROUND_Y, w, 6);

  ctx.fillStyle = '#6e4e56';
  ctx.fillRect(0, GROUND_Y, w, 2);

  // Repeating coping stone joints & subtle terracotta tiles
  for (let rep = -1; rep < 7; rep++) {
    const tx = rep * ROOF_TILE_W - roofShift;

    // Coping joint seam
    ctx.fillStyle = '#181219';
    ctx.fillRect(tx, GROUND_Y, 2, 16);

    // Subtle tile ridge highlight below coping
    ctx.fillStyle = '#2e222f';
    ctx.fillRect(tx + 12, GROUND_Y + 14, ROOF_TILE_W - 24, 4);
    ctx.fillRect(tx + 36, GROUND_Y + 30, ROOF_TILE_W - 48, 3);
  }
}

function drawCat(ctx, t, catX, groundY) {
  const p = phase(t, CYCLE);

  // Body mechanics synced to rotary gallop
  // Extended suspension peaks around p = 0.41; gathered around p = 0.91
  const stretch = Math.sin(2 * Math.PI * (p - 0.16));
  const bodyLift = -11 - 9 * stretch; // -20 at peak flight, -2 when gathered
  const pitchWave = Math.sin(2 * Math.PI * (p - 0.40));

  const chestX = 52 + 12 * stretch;
  const chestY = -90 + bodyLift + 5 * pitchWave;
  const hipX = -52 - 12 * stretch;
  const hipY = -88 + bodyLift - 5 * pitchWave;

  // Mid-back arch: higher (more negative y) when gathered, flatter when extended
  const archOffset = -10 + 9 * stretch;
  const midBackX = (chestX + hipX) * 0.5 - 4;
  const midBackY = (chestY + hipY) * 0.5 - 16 + archOffset;

  // Head follows chest with stabilized gaze
  const headX = chestX + 36 + 3 * stretch;
  const headY = chestY - 30 - 2 * pitchWave;

  // Paw phases (rotary gallop: FH -> NH -> FF -> NF)
  const uFF = (p - 0.50 + 1) % 1;
  const uNF = (p - 0.62 + 1) % 1;
  const uFH = (p - 0.90 + 1) % 1;
  const uNH = (p - 0.02 + 1) % 1;

  // Paw targets in cat-local coordinates (y=0 is rooftop surface)
  const pawFF = computePawTarget(uFF, 62, 42, 26, 36, true);
  const pawNF = computePawTarget(uNF, 66, 44, 24, 38, true);
  const pawFH = computePawTarget(uFH, -58, 38, 46, 34, false);
  const pawNH = computePawTarget(uNH, -54, 40, 48, 36, false);

  // Solve leg joints
  function buildFrontLeg(paw, shoulderOffX, shoulderOffY) {
    const sx = chestX + shoulderOffX;
    const sy = chestY + shoulderOffY;
    // Wrist sits slightly above/behind paw
    const wristAngle = paw.onGround ? -1.45 : -1.1 - 0.5 * Math.sin(Math.PI * paw.s);
    const pawLen = 13;
    const wx = paw.x + Math.cos(wristAngle) * pawLen;
    const wy = paw.y + Math.sin(wristAngle) * pawLen;
    const ik = solve2BoneIK(sx, sy, wx, wy, 44, 42, 1); // elbow bends backward (+1)
    return [
      { x: sx, y: sy, r: 14 },
      { x: ik.jx, y: ik.jy, r: 8.5 },
      { x: ik.ex, y: ik.ey, r: 5.8 },
      { x: paw.x, y: paw.y - 3, r: 5.2 }
    ];
  }

  function buildHindLeg(paw, hipOffX, hipOffY) {
    const hx = hipX + hipOffX;
    const hy = hipY + hipOffY;
    // Hock sits above and behind the paw
    const hockAngle = paw.onGround ? -1.85 : -2.1 + 0.45 * Math.sin(Math.PI * paw.s);
    const metaLen = 28;
    const kx = paw.x + Math.cos(hockAngle) * metaLen;
    const ky = paw.y + Math.sin(hockAngle) * metaLen;
    const ik = solve2BoneIK(hx, hy, kx, ky, 44, 40, -1); // knee bends forward (-1)
    return [
      { x: hx, y: hy, r: 17 },
      { x: ik.jx, y: ik.jy, r: 10 },
      { x: ik.ex, y: ik.ey, r: 6.5 },
      { x: paw.x, y: paw.y - 3, r: 5.2 }
    ];
  }

  const legFF = buildFrontLeg(pawFF, 8, 6);
  const legNF = buildFrontLeg(pawNF, 2, 10);
  const legFH = buildHindLeg(pawFH, 4, 4);
  const legNH = buildHindLeg(pawNH, -2, 6);

  ctx.save();
  ctx.translate(catX, groundY);

  // 1. Contact shadows on rooftop (y = 0)
  const bodyShadowAlpha = 0.34 + 0.14 * (-stretch);
  ctx.fillStyle = `rgba(14, 9, 16, ${bodyShadowAlpha.toFixed(2)})`;
  fillEllipse(ctx, 4, 3, 72 + 12 * stretch, 6, 0);

  const pawsForShadow = [pawFF, pawNF, pawFH, pawNH];
  for (let i = 0; i < pawsForShadow.length; i++) {
    const pw = pawsForShadow[i];
    if (pw.y > -16) {
      const a = 0.42 * (1 + pw.y / 16);
      ctx.fillStyle = `rgba(10, 6, 12, ${a.toFixed(2)})`;
      fillEllipse(ctx, pw.x, 2, 11, 3.2, 0);
    }
  }

  // Palette
  const farTone = '#140f1a';
  const bodyDark = '#1c1524';
  const bodyLit = '#2a2033';
  const rimTone = '#e8a272';
  const earInner = '#8f525d';

  // 2. Far limbs (drawn behind torso)
  drawTaperedLimb(ctx, legFH, farTone, null);
  drawTaperedLimb(ctx, legFF, farTone, null);

  // 3. Flowing whip-like tail (kinematic chain with phase lag)
  const tailPts = [];
  const tailSegs = 6;
  let tx = hipX - 10;
  let ty = hipY - 10;
  tailPts.push({ x: tx, y: ty, r: 8.5 });
  for (let i = 1; i <= tailSegs; i++) {
    const wave = Math.sin(2 * Math.PI * (p - i * 0.085));
    const segAngle = Math.PI + 0.35 + 0.28 * wave - i * 0.07;
    const segLen = 19;
    tx += Math.cos(segAngle) * segLen;
    ty += Math.sin(segAngle) * segLen;
    tailPts.push({ x: tx, y: ty, r: Math.max(3.5, 8.5 - i * 0.85) });
  }
  drawTaperedLimb(ctx, tailPts, bodyDark, rimTone);

  // 4. Far ear (slightly offset forward & darker)
  smoothPath(ctx, [
    { x: headX - 2, y: headY - 12 },
    { x: headX + 4, y: headY - 38 },
    { x: headX + 16, y: headY - 16 }
  ], true);
  ctx.fillStyle = farTone;
  ctx.fill();

  // 5. Unified organic torso + neck
  const torsoGrad = ctx.createLinearGradient(0, midBackY - 10, 0, chestY + 30);
  torsoGrad.addColorStop(0, bodyLit);
  torsoGrad.addColorStop(1, bodyDark);

  const torsoPts = [
    { x: hipX - 18, y: hipY - 8 },
    { x: hipX - 6, y: hipY - 22 },
    { x: midBackX, y: midBackY },
    { x: chestX - 6, y: chestY - 22 },
    { x: headX - 12, y: headY - 8 },
    { x: headX + 2, y: headY + 12 },
    { x: chestX + 22, y: chestY + 10 },
    { x: chestX + 8, y: chestY + 26 },
    { x: midBackX + 4, y: (chestY + hipY) * 0.5 + 16 + archOffset * 0.5 },
    { x: hipX + 6, y: hipY + 18 },
    { x: hipX - 16, y: hipY + 10 }
  ];
  smoothPath(ctx, torsoPts, true);
  ctx.fillStyle = torsoGrad;
  ctx.fill();

  // Rim highlight along spine & neck
  ctx.save();
  smoothPath(ctx, [
    { x: hipX - 10, y: hipY - 19 },
    { x: midBackX, y: midBackY },
    { x: chestX - 5, y: chestY - 22 },
    { x: headX - 10, y: headY - 10 }
  ], false);
  ctx.strokeStyle = rimTone;
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  // 6. Head & Muzzle
  smoothPath(ctx, [
    { x: headX - 18, y: headY - 8 },
    { x: headX - 4, y: headY - 18 },
    { x: headX + 14, y: headY - 11 },
    { x: headX + 26, y: headY - 1 }, // nose bridge
    { x: headX + 24, y: headY + 8 },  // muzzle tip
    { x: headX + 12, y: headY + 13 }, // chin
    { x: headX - 8, y: headY + 14 }
  ], true);
  ctx.fillStyle = bodyLit;
  ctx.fill();

  // Head rim-light
  ctx.save();
  smoothPath(ctx, [
    { x: headX - 6, y: headY - 18 },
    { x: headX + 14, y: headY - 11 },
    { x: headX + 25, y: headY - 2 }
  ], false);
  ctx.strokeStyle = rimTone;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  // Near ear (sharp, expressive feline silhouette)
  smoothPath(ctx, [
    { x: headX - 14, y: headY - 10 },
    { x: headX - 11, y: headY - 40 },
    { x: headX + 4, y: headY - 15 }
  ], true);
  ctx.fillStyle = bodyLit;
  ctx.fill();

  // Inner ear warm accent
  smoothPath(ctx, [
    { x: headX - 10, y: headY - 14 },
    { x: headX - 9, y: headY - 32 },
    { x: headX - 1, y: headY - 16 }
  ], true);
  ctx.fillStyle = earInner;
  ctx.fill();

  // Glowing golden-amber eye
  ctx.fillStyle = '#ffbe55';
  fillEllipse(ctx, headX + 11, headY - 3, 4.5, 2.7, -0.18);
  ctx.fillStyle = '#18111c';
  fillEllipse(ctx, headX + 11.5, headY - 3, 1.3, 2.4, -0.1);
  ctx.fillStyle = '#fff5d6';
  fillEllipse(ctx, headX + 10, headY - 3.8, 1.0, 0.8, 0);

  // Subtle nose & whiskers
  ctx.fillStyle = '#c46c72';
  fillEllipse(ctx, headX + 24.5, headY + 1.5, 2.2, 1.6, 0.2);

  ctx.strokeStyle = 'rgba(245, 210, 185, 0.45)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(headX + 18, headY + 5);
  ctx.lineTo(headX + 36, headY + 3);
  ctx.moveTo(headX + 18, headY + 7);
  ctx.lineTo(headX + 35, headY + 9);
  ctx.stroke();

  // 7. Near limbs (drawn in front of torso with subtle rim-light)
  drawTaperedLimb(ctx, legNH, bodyDark, rimTone);
  drawTaperedLimb(ctx, legNF, bodyDark, rimTone);

  ctx.restore();
}

function draw(ctx, t, w, h) {
  ctx.clearRect(0, 0, w, h);

  drawBackground(ctx, t, w, h);
  drawForegroundRoof(ctx, t, w, h);

  // Subtle horizontal surge in sync with stride
  const p = phase(t, CYCLE);
  const surgeX = 7 * Math.sin(2 * Math.PI * (p - 0.25));
  drawCat(ctx, t, w * 0.49 + surgeX, GROUND_Y);
}
