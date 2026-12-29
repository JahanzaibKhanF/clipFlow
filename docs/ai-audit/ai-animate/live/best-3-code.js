// cycle: 0.75

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function solveIK(x0, y0, tx, ty, l1, l2, bendSign) {
  let dx = tx - x0;
  let dy = ty - y0;
  let d = Math.hypot(dx, dy);
  const maxD = (l1 + l2) * 0.992;
  const minD = Math.abs(l1 - l2) + 2;
  if (d > maxD) {
    dx *= maxD / d;
    dy *= maxD / d;
    d = maxD;
  } else if (d < minD) {
    const s = minD / (d || 1);
    dx *= s;
    dy *= s;
    d = minD;
  }
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const mx = x0 + (a * dx) / d;
  const my = y0 + (a * dy) / d;
  const jx = mx + bendSign * ((-dy * h) / d);
  const jy = my + bendSign * ((dx * h) / d);
  return { jx, jy, ex: x0 + dx, ey: y0 + dy };
}

// Build a single smooth tapering polygon around a polyline of joints + widths
function drawTaperedLimb(ctx, pts, widths, fillStyle, sockColor) {
  const n = pts.length;
  const left = [];
  const right = [];

  for (let i = 0; i < n; i++) {
    let nx = 0;
    let ny = 0;
    if (i === 0) {
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const len = Math.hypot(dx, dy) || 1;
      nx = -dy / len;
      ny = dx / len;
    } else if (i === n - 1) {
      const dx = pts[n - 1].x - pts[n - 2].x;
      const dy = pts[n - 1].y - pts[n - 2].y;
      const len = Math.hypot(dx, dy) || 1;
      nx = -dy / len;
      ny = dx / len;
    } else {
      const dx1 = pts[i].x - pts[i - 1].x;
      const dy1 = pts[i].y - pts[i - 1].y;
      const l1 = Math.hypot(dx1, dy1) || 1;
      const dx2 = pts[i + 1].x - pts[i].x;
      const dy2 = pts[i + 1].y - pts[i].y;
      const l2 = Math.hypot(dx2, dy2) || 1;
      const n1x = -dy1 / l1;
      const n1y = dx1 / l1;
      const n2x = -dy2 / l2;
      const n2y = dx2 / l2;
      nx = n1x + n2x;
      ny = n1y + n2y;
      const nl = Math.hypot(nx, ny) || 1;
      const dot = clamp(n1x * n2x + n1y * n2y, -0.5, 1);
      const scale = Math.min(1.32, 1 / Math.sqrt((1 + dot) * 0.5 + 0.001));
      nx = (nx / nl) * scale;
      ny = (ny / nl) * scale;
    }
    const w = widths[i];
    left.push({ x: pts[i].x + nx * w, y: pts[i].y + ny * w });
    right.push({ x: pts[i].x - nx * w, y: pts[i].y - ny * w });
  }

  // Rounded paw tip extending slightly forward from the last joint
  const last = pts[n - 1];
  const prev = pts[n - 2];
  const tdx = last.x - prev.x;
  const tdy = last.y - prev.y;
  const tlen = Math.hypot(tdx, tdy) || 1;
  const tip = {
    x: last.x + (tdx / tlen) * widths[n - 1] * 0.95,
    y: last.y + (tdy / tlen) * widths[n - 1] * 0.75
  };

  const outline = left.concat([tip], right.reverse());

  ctx.save();
  ctx.beginPath();
  smoothPath(ctx, outline, true);
  ctx.fillStyle = fillStyle;
  ctx.fill();

  // Cream paw sock clipped cleanly to the limb outline
  if (sockColor) {
    ctx.clip();
    ctx.fillStyle = sockColor;
    fillEllipse(ctx, last.x + 2, last.y + 1, widths[n - 1] * 2.1, widths[n - 1] * 1.5, 0);
  }
  ctx.restore();
}

function getPawTarget(p, offset, isFront, rootX, rootY, groundLocalY) {
  const u = (p - offset + 1) % 1;
  const stanceFrac = 0.25;
  const frontReach = isFront ? 50 : 28;
  const backPush = isFront ? -28 : -54;
  const liftH = isFront ? 30 : 32;

  let px, py, pawAngle;
  if (u < stanceFrac) {
    const s = u / stanceFrac;
    px = rootX + lerp(frontReach, backPush, s);
    py = groundLocalY;
    pawAngle = lerp(-0.15, 0.35, s);
  } else {
    const s = (u - stanceFrac) / (1 - stanceFrac);
    // Smooth swing: quick kick back, tuck high, then reach forward
    const swingX = Math.sin(Math.PI * (s - 0.5)) * 0.5 + 0.5;
    const kick = Math.sin(Math.PI * s) * (isFront ? -8 : -12);
    px = rootX + lerp(backPush, frontReach, swingX) + kick;
    const arc = Math.sin(Math.PI * Math.pow(s, 0.85));
    py = groundLocalY - arc * liftH;
    pawAngle = lerp(0.45, -0.35, s);
  }
  return { x: px, y: py, angle: pawAngle };
}

function drawBackground(ctx, w, h, groundY) {
  // Soft golden-hour sky
  const skyGrad = ctx.createLinearGradient(0, 0, 0, groundY);
  skyGrad.addColorStop(0, "#d7e5ec");
  skyGrad.addColorStop(0.55, "#f2e5d2");
  skyGrad.addColorStop(1, "#fae0c0");
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, groundY + 4);

  // Subtle warm sun glow (top-left light source)
  const sunGrad = ctx.createRadialGradient(105, 70, 8, 105, 70, 150);
  sunGrad.addColorStop(0, "rgba(255, 249, 224, 0.75)");
  sunGrad.addColorStop(0.4, "rgba(255, 232, 185, 0.28)");
  sunGrad.addColorStop(1, "rgba(255, 232, 185, 0)");
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, 300, 240);

  // Distant rolling hills (low contrast)
  ctx.beginPath();
  smoothPath(ctx, [
    { x: -20, y: groundY },
    { x: -20, y: 205 },
    { x: 110, y: 185 },
    { x: 250, y: 208 },
    { x: 420, y: 178 },
    { x: 560, y: 196 },
    { x: w + 20, y: 182 },
    { x: w + 20, y: groundY }
  ], true);
  ctx.fillStyle = "#c1cfc0";
  ctx.fill();

  // Midground hill
  ctx.beginPath();
  smoothPath(ctx, [
    { x: -20, y: groundY },
    { x: -20, y: 224 },
    { x: 160, y: 214 },
    { x: 330, y: 226 },
    { x: 510, y: 208 },
    { x: w + 20, y: 220 },
    { x: w + 20, y: groundY }
  ], true);
  ctx.fillStyle = "#a5b99f";
  ctx.fill();

  // Soft distant bushes
  const bushes = [
    { x: 75, y: 236, rx: 38, ry: 22 },
    { x: 115, y: 240, rx: 28, ry: 17 },
    { x: 380, y: 238, rx: 42, ry: 20 },
    { x: 545, y: 234, rx: 46, ry: 24 },
    { x: 590, y: 240, rx: 30, ry: 18 }
  ];
  ctx.fillStyle = "#8ea688";
  for (const b of bushes) {
    fillEllipse(ctx, b.x, b.y, b.rx, b.ry, 0);
  }

  // Meadow grass strip behind path
  const grassGrad = ctx.createLinearGradient(0, 240, 0, groundY + 4);
  grassGrad.addColorStop(0, "#97ae84");
  grassGrad.addColorStop(1, "#829b70");
  ctx.fillStyle = grassGrad;
  ctx.fillRect(0, 240, w, groundY - 236);

  // Dirt/sand running path
  const pathGrad = ctx.createLinearGradient(0, groundY - 12, 0, h);
  pathGrad.addColorStop(0, "#d8c3a0");
  pathGrad.addColorStop(0.45, "#ccb38c");
  pathGrad.addColorStop(1, "#b99c74");
  ctx.fillStyle = pathGrad;
  ctx.fillRect(0, groundY - 12, w, h - (groundY - 12));

  // Soft grass edge overlapping top of path
  ctx.fillStyle = "#8ca478";
  for (let gx = 10; gx < w; gx += 46) {
    fillEllipse(ctx, gx, groundY - 12, 28, 5, 0);
  }

  // Subtle path pebbles
  ctx.fillStyle = "rgba(130, 105, 75, 0.25)";
  const pebbles = [
    [60, 294, 5, 2], [145, 312, 7, 2.5], [230, 288, 4, 1.8],
    [325, 318, 6, 2], [435, 296, 5, 2], [530, 310, 8, 2.5], [600, 290, 4, 1.8]
  ];
  for (const [px, py, rx, ry] of pebbles) {
    fillEllipse(ctx, px, py, rx, ry, 0.08);
  }

  // Foreground soft grass strip at very bottom
  ctx.fillStyle = "#7a9267";
  ctx.fillRect(0, h - 18, w, 18);
  for (let gx = 0; gx < w + 30; gx += 34) {
    fillEllipse(ctx, gx, h - 16, 24, 7, 0);
  }
}

function drawDustPuffs(ctx, t, groundY) {
  // Deterministic dust puffs for the middle strides so t=0 and t=3 are identical
  const puffEvents = [
    { x: 185, t0: 0.96 },
    { x: 375, t0: 1.56 },
    { x: 435, t0: 1.71 },
    { x: 560, t0: 2.28 }
  ];
  for (const ev of puffEvents) {
    const dt = t - ev.t0;
    if (dt > 0 && dt < 0.42) {
      const k = dt / 0.42;
      const alpha = (1 - k) * 0.32;
      ctx.fillStyle = `rgba(225, 206, 175, ${alpha.toFixed(3)})`;
      fillEllipse(ctx, ev.x - k * 24, groundY - 4 - k * 10, 8 + k * 14, 4 + k * 6, -0.15);
      fillEllipse(ctx, ev.x - 10 - k * 32, groundY - 2 - k * 6, 5 + k * 9, 3 + k * 4, 0.1);
    }
  }
}

function drawCat(ctx, p, catX, groundY) {
  const angle = 2 * Math.PI * p;

  // Vertical bounce of body center of mass
  const bob = -7 * Math.cos(angle) - 5 * Math.cos(2 * angle) + 3 * Math.sin(angle);
  const bodyWorldY = groundY - 58 + bob;

  // Contact shadow on ground
  const heightAbove = groundY - bodyWorldY;
  const shadowScale = clamp(1 - (heightAbove - 50) * 0.012, 0.58, 1.08);
  const shadowAlpha = clamp(0.28 - (heightAbove - 50) * 0.004, 0.12, 0.3);
  ctx.fillStyle = `rgba(80, 62, 42, ${shadowAlpha.toFixed(3)})`;
  fillEllipse(ctx, catX - 4, groundY + 1, 68 * shadowScale, 9 * shadowScale, 0);

  // Spine arch (-0.25 stretched, +1.0 gathered) and body pitch
  const arch = 0.32 - 0.65 * Math.cos(2 * Math.PI * (p - 0.05));
  const pitch = 0.08 * Math.cos(2 * Math.PI * (p - 0.16));

  ctx.save();
  ctx.translate(catX, bodyWorldY);
  ctx.rotate(pitch);

  const groundLocalY = groundY - bodyWorldY;

  // Key torso anchors in local coordinates
  const spineHalf = 52 - 9 * arch;
  const shX = spineHalf;
  const shY = 6 - 2 * arch;
  const hipX = -spineHalf;
  const hipY = 4 - 2 * arch;

  // Colors (top-left warm sunlight)
  const furFar = "#b85d27";
  const furMain = "#df7b35";
  const furLight = "#f29b4b";
  const furDark = "#b55622";
  const furCream = "#f8ead3";
  const stripeColor = "rgba(150, 62, 18, 0.45)";

  // Helper to draw a front or hind leg
  function paintFrontLeg(phaseOffset, isFar) {
    const rootX = shX - (isFar ? 4 : 6);
    const rootY = shY + 5;
    const target = getPawTarget(p, phaseOffset, true, rootX, rootY, groundLocalY - 3);
    const ik = solveIK(rootX, rootY, target.x, target.y, 28, 28, 1);

    // Paw tip extends slightly forward
    const pawX = ik.ex + Math.cos(target.angle) * 9;
    const pawY = Math.min(groundLocalY + 1, ik.ey + Math.sin(target.angle) * 4 + 3);

    const pts = [
      { x: rootX, y: rootY - 4 },
      { x: ik.jx, y: ik.jy },
      { x: ik.ex, y: ik.ey },
      { x: pawX, y: pawY }
    ];
    const widths = [11.5, 7.2, 5.2, 5.6];
    drawTaperedLimb(ctx, pts, widths, isFar ? furFar : furMain, isFar ? "#dfc8a8" : furCream);
  }

  function paintHindLeg(phaseOffset, isFar) {
    const rootX = hipX + (isFar ? 6 : 4);
    const rootY = hipY + 2;
    const target = getPawTarget(p, phaseOffset, false, rootX, rootY, groundLocalY - 2);

    // Target for hock is slightly above & behind the paw
    const hockTargetX = target.x - 10;
    const hockTargetY = target.y - 16;
    const ik = solveIK(rootX, rootY, hockTargetX, hockTargetY, 30, 30, -1);

    const pawX = target.x + 4;
    const pawY = Math.min(groundLocalY + 1, target.y + 2);

    const pts = [
      { x: rootX - 2, y: rootY - 4 },
      { x: ik.jx, y: ik.jy },
      { x: ik.ex, y: ik.ey },
      { x: pawX, y: pawY }
    ];
    const widths = [14.5, 9.0, 5.5, 5.8];
    drawTaperedLimb(ctx, pts, widths, isFar ? furFar : furMain, isFar ? "#dfc8a8" : furCream);
  }

  // 1. Far limbs (behind torso)
  paintHindLeg(0.72, true);
  paintFrontLeg(0.28, true);

  // 2. Flowing Tail (one smooth tapering shape with wave follow-through)
  const tailPts = [];
  const tailWidths = [];
  const tailSegs = 8;
  const tailBaseX = hipX - 8;
  const tailBaseY = hipY - 12;
  for (let i = 0; i <= tailSegs; i++) {
    const f = i / tailSegs;
    const wave = Math.sin(angle - f * 3.1 + 0.6) * (6 + f * 18);
    const lift = -18 * f + 24 * f * f * 0.4;
    tailPts.push({
      x: tailBaseX - f * 86,
      y: tailBaseY + lift + wave - arch * 6 * f
    });
    tailWidths.push(lerp(8.5, 3.8, Math.pow(f, 0.8)));
  }
  drawTaperedLimb(ctx, tailPts, tailWidths, furMain, furCream);

  // Tabby bands on the tail
  ctx.save();
  ctx.strokeStyle = stripeColor;
  ctx.lineWidth = 4.5;
  ctx.lineCap = "round";
  for (const idx of [2, 4, 6]) {
    const tp = tailPts[idx];
    const prev = tailPts[idx - 1];
    const dx = tp.x - prev.x;
    const dy = tp.y - prev.y;
    const l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * tailWidths[idx] * 0.72;
    const ny = (dx / l) * tailWidths[idx] * 0.72;
    ctx.beginPath();
    ctx.moveTo(tp.x - nx, tp.y - ny);
    ctx.lineTo(tp.x + nx, tp.y + ny);
    ctx.stroke();
  }
  ctx.restore();

  // 3. Torso + Neck as ONE continuous organic silhouette
  const backLift = -16 * arch;
  const bellyLift = -10 * arch;
  const torsoPts = [
    { x: shX + 20, y: shY - 18 },              // neck front / throat
    { x: shX + 10, y: shY - 26 },              // back of neck
    { x: shX - 6, y: shY - 22 },               // withers / shoulders
    { x: 0, y: -20 + backLift },               // mid-back
    { x: hipX + 8, y: hipY - 20 },             // croup
    { x: hipX - 16, y: hipY - 8 },             // rump
    { x: hipX - 12, y: hipY + 14 },            // back of thigh
    { x: hipX + 16, y: hipY + 16 },            // flank tuck
    { x: 0, y: 20 + bellyLift },               // belly
    { x: shX - 8, y: shY + 20 },               // ribcage
    { x: shX + 22, y: shY + 8 },               // chest front
    { x: shX + 24, y: shY - 6 }                // lower throat
  ];

  const torsoGrad = ctx.createLinearGradient(0, -34, 0, 26);
  torsoGrad.addColorStop(0, furLight);
  torsoGrad.addColorStop(0.55, furMain);
  torsoGrad.addColorStop(1, furDark);

  ctx.save();
  ctx.beginPath();
  smoothPath(ctx, torsoPts, true);
  ctx.fillStyle = torsoGrad;
  ctx.fill();
  ctx.clip();

  // Cream chest and soft underbelly
  ctx.fillStyle = furCream;
  fillEllipse(ctx, shX + 20, shY + 4, 15, 16, -0.3);
  fillEllipse(ctx, 2, 22 + bellyLift, 38, 10, 0.05);

  // Subtle ginger tabby stripes along the back
  ctx.strokeStyle = stripeColor;
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  for (let sx = -28; sx <= 24; sx += 14) {
    ctx.beginPath();
    ctx.moveTo(sx, -24 + backLift * 0.7);
    ctx.quadraticCurveTo(sx - 4, -8 + backLift * 0.4, sx - 2, 4);
    ctx.stroke();
  }
  ctx.restore();

  // 4. Head, Ears & Expressive Face (stabilized against pitch)
  const headX = shX + 28;
  const headY = shY - 26;
  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(-pitch * 0.72); // head stays steady while body pitches

  // Far ear (darker)
  ctx.beginPath();
  smoothPath(ctx, [
    { x: 2, y: -14 },
    { x: 10, y: -33 },
    { x: 18, y: -16 }
  ], true);
  ctx.fillStyle = furFar;
  ctx.fill();

  // Main head & muzzle silhouette
  const headPts = [
    { x: -16, y: 12 },   // back of jaw
    { x: -20, y: -4 },   // back of skull
    { x: -8, y: -20 },   // crown
    { x: 10, y: -19 },   // forehead
    { x: 22, y: -8 },    // nose bridge
    { x: 28, y: -1 },    // nose tip
    { x: 25, y: 8 },     // upper lip
    { x: 14, y: 13 },    // chin
    { x: -2, y: 15 }     // cheek
  ];
  const headGrad = ctx.createLinearGradient(-15, -22, 20, 16);
  headGrad.addColorStop(0, furLight);
  headGrad.addColorStop(0.65, furMain);
  headGrad.addColorStop(1, furDark);

  ctx.beginPath();
  smoothPath(ctx, headPts, true);
  ctx.fillStyle = headGrad;
  ctx.fill();

  // Cream muzzle & chin highlight
  ctx.fillStyle = furCream;
  fillEllipse(ctx, 18, 6, 10, 6.5, -0.15);

  // Near ear + soft pink inner ear
  ctx.beginPath();
  smoothPath(ctx, [
    { x: -13, y: -11 },
    { x: -11, y: -35 },
    { x: 3, y: -17 }
  ], true);
  ctx.fillStyle = furMain;
  ctx.fill();

  ctx.beginPath();
  smoothPath(ctx, [
    { x: -10, y: -14 },
    { x: -9, y: -29 },
    { x: -1, y: -17 }
  ], true);
  ctx.fillStyle = "#f2a6a0";
  ctx.fill();

  // Forehead tabby "M" markings
  ctx.strokeStyle = stripeColor;
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-2, -16);
  ctx.lineTo(4, -12);
  ctx.moveTo(4, -17);
  ctx.lineTo(10, -12);
  ctx.stroke();

  // Expressive green/amber eye
  ctx.fillStyle = "#76b83f";
  fillEllipse(ctx, 12, -5, 4.6, 3.6, -0.15);
  // Slit pupil
  ctx.fillStyle = "#182112";
  fillEllipse(ctx, 12.6, -5, 1.5, 3.0, -0.1);
  // Eye catchlight
  ctx.fillStyle = "#ffffff";
  fillEllipse(ctx, 11.2, -6.2, 1.2, 1.1, 0);

  // Pink nose
  ctx.fillStyle = "#e87e7e";
  fillEllipse(ctx, 26.2, -0.5, 2.6, 2.0, 0.2);

  // Subtle whiskers
  ctx.strokeStyle = "rgba(255, 248, 236, 0.85)";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(20, 4);
  ctx.quadraticCurveTo(32, 2, 42, 4);
  ctx.moveTo(19, 6);
  ctx.quadraticCurveTo(31, 7, 40, 10);
  ctx.moveTo(18, 8);
  ctx.quadraticCurveTo(28, 11, 35, 15);
  ctx.stroke();

  ctx.restore(); // end head

  // 5. Near limbs (in front of torso)
  paintHindLeg(0.80, false);
  paintFrontLeg(0.36, false);

  ctx.restore(); // end cat
}

function draw(ctx, t, w, h) {
  const groundY = 278;
  const p = phase(t, 0.75);

  // Background
  drawBackground(ctx, w, h, groundY);

  // Subtle dust puffs where paws push off
  drawDustPuffs(ctx, t, groundY);

  // Cat runs smoothly across the entire frame from off-screen left to off-screen right
  const catX = -190 + (t / 3) * 1020;
  drawCat(ctx, p, catX, groundY);
}
