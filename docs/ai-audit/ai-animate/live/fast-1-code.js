// cycle: 1
function draw(ctx, t, w, h) {
  const FLAP_PERIOD = 1;
  const p = phase(t, FLAP_PERIOD);
  const theta = p * Math.PI * 2;

  // Asymmetric wingbeat: faster power downstroke, graceful recovery upstroke
  const flapAt = (ang) => 0.18 + 0.92 * Math.cos(ang) + 0.2 * Math.sin(2 * ang);

  // Body reaction: rises on downstroke, dips slightly on upstroke, gentle pitch & hover
  const bodyBobZ = -7.5 * Math.cos(theta - 0.55) - 1.5 * Math.sin(2 * theta);
  const bodyForwardX = 2.5 * Math.sin(theta);
  const pitch = 0.22 + 0.07 * Math.sin(theta - 0.4);
  const roll = 0.52 + 0.04 * Math.cos(theta);
  const yaw = -0.36;

  // Scale so butterfly occupies ~50% of frame height (180px+)
  const scale = Math.min(w, h) / 345;
  const cx = w * 0.5 + bodyForwardX * scale;
  const cy = h * 0.53 - bodyBobZ * scale;

  const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
  const cosR = Math.cos(roll), sinR = Math.sin(roll);
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);

  function project(x, y, z) {
    // Pitch around Y (+X nose tilts toward +Z up)
    const x1 = x * cosP - z * sinP;
    const z1 = x * sinP + z * cosP;
    const y1 = y;
    // Roll around X (+Z dorsal tilts toward -Y camera)
    const y2 = y1 * cosR - z1 * sinR;
    const z2 = y1 * sinR + z1 * cosR;
    const x2 = x1;
    // Yaw around Z
    const x3 = x2 * cosY - y2 * sinY;
    const y3 = x2 * sinY + y2 * cosY;
    const z3 = z2;
    return {
      x: cx + x3 * scale,
      y: cy - z3 * scale,
      d: y3
    };
  }

  // Transform a wing-local (u, v) point into 2D screen coordinates with spanwise & chordwise flex
  function wingPoint(u, v, side, hingeX, hingeY, hingeZ, maxSpan) {
    const s = Math.max(0, Math.min(1, v / maxSpan));
    const chordLag = Math.max(0, -u / 55) * 0.16;
    const alpha = flapAt(theta - 0.42 * s - chordLag);
    // Subtle aerodynamic camber
    const camber = Math.sin(s * Math.PI) * 3.5 * Math.sin(theta - 0.3);
    const x = hingeX + u;
    const y = side * (hingeY + v * Math.cos(alpha));
    const z = hingeZ + v * Math.sin(alpha) + camber;
    return project(x, y, z);
  }

  function mapWingPoly(pts, side, hx, hy, hz, maxSpan) {
    const out = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      out[i] = wingPoint(pts[i][0], pts[i][1], side, hx, hy, hz, maxSpan);
    }
    return out;
  }

  function drawSpot(u, v, ru, rv, side, hx, hy, hz, maxSpan, color) {
    const c = wingPoint(u, v, side, hx, hy, hz, maxSpan);
    const pu = wingPoint(u + ru, v, side, hx, hy, hz, maxSpan);
    const pv = wingPoint(u, v + rv, side, hx, hy, hz, maxSpan);
    const rx = Math.hypot(pu.x - c.x, pu.y - c.y);
    const ry = Math.hypot(pv.x - c.x, pv.y - c.y);
    const rot = Math.atan2(pu.y - c.y, pu.x - c.x);
    ctx.fillStyle = color;
    fillEllipse(ctx, c.x, c.y, Math.max(0.8, rx), Math.max(0.8, ry), rot);
  }

  // Wing geometry definitions in (u: chord, v: span)
  const foreOutline = [
    [13, 0], [26, 22], [36, 52], [39, 84], [34, 108],
    [24, 118], [10, 116], [-3, 104], [-13, 88], [-19, 70],
    [-22, 50], [-21, 30], [-15, 12], [-5, 0]
  ];

  // Inner orange field of forewing (leaves dark border around apex & outer margin)
  const foreInner = [
    [11, 2], [22, 22], [31, 50], [31, 78], [22, 98],
    [10, 103], [-2, 94], [-10, 78], [-14, 56], [-16, 34],
    [-12, 14], [-4, 2]
  ];

  const foreVeins = [
    [[8, 12], [18, 42], [24, 72], [28, 100]],
    [[4, 14], [12, 48], [14, 80], [16, 108]],
    [[0, 14], [4, 48], [3, 78], [0, 102]],
    [[-3, 12], [-4, 44], [-8, 70], [-12, 86]],
    [[-6, 10], [-11, 38], [-16, 58], [-20, 68]],
    [[-9, 8], [-14, 26], [-19, 42], [-21, 48]]
  ];

  const foreSpots = [
    [22, 109, 2.3, 1.8], [13, 111, 2.4, 1.9], [3, 105, 2.2, 1.8],
    [-5, 93, 2.0, 1.7], [-12, 77, 1.9, 1.7], [-16, 59, 1.8, 1.7],
    [-18, 41, 1.7, 1.6], [-16, 24, 1.6, 1.5],
    [28, 103, 1.5, 1.3], [19, 106, 1.6, 1.4], [9, 101, 1.5, 1.4],
    [0, 89, 1.4, 1.3], [-7, 73, 1.4, 1.3], [-12, 55, 1.3, 1.3]
  ];

  const hindOutline = [
    [11, 0], [14, 22], [9, 48], [-3, 68], [-17, 76],
    [-31, 71], [-43, 59], [-50, 43], [-52, 26], [-45, 12],
    [-31, 3], [-14, 0]
  ];

  const hindInner = [
    [9, 2], [11, 20], [5, 44], [-5, 60], [-17, 65],
    [-28, 60], [-37, 48], [-42, 34], [-43, 20], [-37, 10],
    [-26, 3], [-12, 2]
  ];

  const hindVeins = [
    [[4, 10], [3, 34], [-2, 54], [-6, 68]],
    [[-2, 10], [-7, 34], [-14, 54], [-20, 73]],
    [[-8, 9], [-16, 32], [-27, 50], [-36, 63]],
    [[-14, 8], [-24, 26], [-36, 40], [-47, 47]],
    [[-18, 6], [-29, 18], [-40, 26], [-50, 28]],
    [[-20, 4], [-30, 10], [-40, 14], [-45, 13]]
  ];

  const hindSpots = [
    [-10, 68, 1.9, 1.9], [-21, 70, 2.0, 2.0], [-33, 64, 2.0, 2.0],
    [-42, 52, 2.0, 1.9], [-47, 37, 1.9, 1.9], [-47, 21, 1.8, 1.8],
    [-40, 11, 1.6, 1.6],
    [-15, 64, 1.3, 1.3], [-25, 64, 1.4, 1.4], [-35, 57, 1.4, 1.4],
    [-42, 45, 1.3, 1.3], [-44, 30, 1.3, 1.3]
  ];

  function drawWingPart(isFore, side) {
    const hx = isFore ? 3 : -4;
    const hy = isFore ? 3.5 : 3.0;
    const hz = isFore ? 3.5 : 2.0;
    const maxSpan = isFore ? 118 : 76;
    const outline = isFore ? foreOutline : hindOutline;
    const inner = isFore ? foreInner : hindInner;
    const veins = isFore ? foreVeins : hindVeins;
    const spots = isFore ? foreSpots : hindSpots;

    // Determine dorsal vs ventral visibility via 2D projected triangle winding
    const pRoot = wingPoint(0, 8, side, hx, hy, hz, maxSpan);
    const pTip = wingPoint(isFore ? 15 : -18, maxSpan * 0.85, side, hx, hy, hz, maxSpan);
    const pTrail = wingPoint(isFore ? -18 : -40, maxSpan * 0.4, side, hx, hy, hz, maxSpan);
    const cross = (pTip.x - pRoot.x) * (pTrail.y - pRoot.y) - (pTip.y - pRoot.y) * (pTrail.x - pRoot.x);
    const isDorsal = (side * cross) < 0;

    // Dynamic lighting modulation based on wing angle
    const sMid = 0.55;
    const alphaMid = flapAt(theta - 0.42 * sMid);
    const lightBoost = isDorsal
      ? 0.5 + 0.5 * Math.sin(alphaMid + 0.4) * (side > 0 ? 1 : -0.6)
      : 0.35;

    const poly = mapWingPoly(outline, side, hx, hy, hz, maxSpan);

    // Light rim outside the dark wing border so it reads cleanly on dark video
    ctx.save();
    smoothPath(ctx, poly, true);
    ctx.strokeStyle = 'rgba(255, 248, 235, 0.52)';
    ctx.lineWidth = 2.6 * scale;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Dark outer border / wing silhouette
    smoothPath(ctx, poly, true);
    ctx.fillStyle = '#1A1418';
    ctx.fill();
    ctx.strokeStyle = '#100C0F';
    ctx.lineWidth = 1.2 * scale;
    ctx.stroke();

    // Clip interior details to wing silhouette
    ctx.clip();

    // Vibrant orange-amber interior (or softer warm buff on ventral underside)
    const innerPoly = mapWingPoly(inner, side, hx, hy, hz, maxSpan);
    const gStart = wingPoint(0, 4, side, hx, hy, hz, maxSpan);
    const gEnd = wingPoint(isFore ? 12 : -22, maxSpan * 0.85, side, hx, hy, hz, maxSpan);
    const grad = ctx.createLinearGradient(gStart.x, gStart.y, gEnd.x, gEnd.y);
    if (isDorsal) {
      const farDim = side > 0 ? 0.92 : 1.0;
      grad.addColorStop(0, side > 0 ? '#C84B08' : '#D95309');
      grad.addColorStop(0.45, lightBoost > 0.55 ? '#F78A14' : '#EC740C');
      grad.addColorStop(1, farDim < 1 ? '#F29F24' : '#FFB538');
    } else {
      grad.addColorStop(0, '#D98A4E');
      grad.addColorStop(0.5, '#F0B675');
      grad.addColorStop(1, '#F7CE94');
    }

    smoothPath(ctx, innerPoly, true);
    ctx.fillStyle = grad;
    ctx.fill();

    // Warm apical accent patches on forewing
    if (isFore) {
      drawSpot(24, 92, 4.2, 6.0, side, hx, hy, hz, maxSpan, isDorsal ? '#FFB84D' : '#FCE0B2');
      drawSpot(16, 98, 3.5, 5.2, side, hx, hy, hz, maxSpan, isDorsal ? '#FFC96B' : '#FCE5BE');
    }

    // Dark wing veins following the wing curve
    ctx.strokeStyle = isDorsal ? 'rgba(26, 20, 24, 0.88)' : 'rgba(42, 32, 36, 0.72)';
    ctx.lineWidth = (isFore ? 1.55 : 1.35) * scale;
    ctx.lineCap = 'round';
    for (let i = 0; i < veins.length; i++) {
      const vPts = mapWingPoly(veins[i], side, hx, hy, hz, maxSpan);
      smoothPath(ctx, vPts, false);
      ctx.stroke();
    }

    // Crisp cream-white marginal spots
    const spotColor = isDorsal ? '#FFF8EB' : '#FFFDF7';
    for (let i = 0; i < spots.length; i++) {
      const sp = spots[i];
      drawSpot(sp[0], sp[1], sp[2], sp[3], side, hx, hy, hz, maxSpan, spotColor);
    }

    ctx.restore();
  }

  function drawWingPair(side) {
    // Determine whether forewing or hindwing overlaps on top from this viewpoint
    const pRoot = wingPoint(0, 8, side, 3, 3.5, 3.5, 118);
    const pTip = wingPoint(15, 100, side, 3, 3.5, 3.5, 118);
    const pTrail = wingPoint(-18, 45, side, 3, 3.5, 3.5, 118);
    const cross = (pTip.x - pRoot.x) * (pTrail.y - pRoot.y) - (pTip.y - pRoot.y) * (pTrail.x - pRoot.x);
    const isDorsal = (side * cross) < 0;

    if (isDorsal) {
      drawWingPart(false, side);
      drawWingPart(true, side);
    } else {
      drawWingPart(true, side);
      drawWingPart(false, side);
    }
  }

  function drawLeg(side, xOff, lag) {
    const sway = Math.sin(theta - lag) * 1.2;
    const p0 = project(xOff, side * 2.5, -1.5);
    const p1 = project(xOff - 3, side * 4.5, -7.5 + sway * 0.4);
    const p2 = project(xOff - 8, side * 3.5, -12.5 + sway);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
    ctx.strokeStyle = 'rgba(255, 248, 235, 0.4)';
    ctx.lineWidth = 2.6 * scale;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
    ctx.strokeStyle = side > 0 ? '#161114' : '#241D21';
    ctx.lineWidth = 1.4 * scale;
    ctx.stroke();
  }

  function drawAntenna(side) {
    const sway = Math.sin(theta - 0.7 - side * 0.2) * 2.2;
    const pts = [
      project(15, side * 1.4, 5.5),
      project(24, side * 4.2, 12.5 + sway * 0.3),
      project(34, side * 8.0, 18.5 + sway * 0.7),
      project(42, side * 11.2, 21.5 + sway)
    ];

    // Light rim
    smoothPath(ctx, pts, false);
    ctx.strokeStyle = 'rgba(255, 248, 235, 0.45)';
    ctx.lineWidth = 2.4 * scale;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Dark shaft
    smoothPath(ctx, pts, false);
    ctx.strokeStyle = '#181316';
    ctx.lineWidth = 1.2 * scale;
    ctx.stroke();

    // Clubbed tip
    const tip = pts[3];
    const prev = pts[2];
    const ang = Math.atan2(tip.y - prev.y, tip.x - prev.x);
    ctx.fillStyle = '#181316';
    fillEllipse(ctx, tip.x, tip.y, 2.5 * scale, 1.3 * scale, ang);
  }

  function drawBody() {
    // Far-side tucked legs
    drawLeg(1, 5, 0.3);
    drawLeg(1, 0, 0.5);

    // Abdomen: single smooth tapering outline built from centerline + varying half-width
    const abSteps = 10;
    const leftPts = [];
    const rightPts = [];
    const centerPts = [];
    for (let i = 0; i <= abSteps; i++) {
      const u = i / abSteps;
      const ax = -5 - u * 39;
      const az = -0.5 - Math.sin(u * Math.PI * 0.75) * 4.5 - u * 2.0;
      const pt = project(ax, 0, az);
      centerPts.push(pt);
    }

    for (let i = 0; i <= abSteps; i++) {
      const u = i / abSteps;
      const pCurr = centerPts[i];
      const pPrev = centerPts[Math.max(0, i - 1)];
      const pNext = centerPts[Math.min(abSteps, i + 1)];
      const tx = pNext.x - pPrev.x;
      const ty = pNext.y - pPrev.y;
      const len = Math.hypot(tx, ty) || 1;
      const nx = -ty / len;
      const ny = tx / len;
      const halfW = (4.2 * Math.sin(Math.pow(1 - u, 0.65) * Math.PI * 0.55) + 0.8 * (1 - u)) * scale;
      leftPts.push({ x: pCurr.x + nx * halfW, y: pCurr.y + ny * halfW });
      rightPts.unshift({ x: pCurr.x - nx * halfW, y: pCurr.y - ny * halfW });
    }

    const abOutline = leftPts.concat(rightPts);

    // Light rim around abdomen
    smoothPath(ctx, abOutline, true);
    ctx.strokeStyle = 'rgba(255, 248, 235, 0.45)';
    ctx.lineWidth = 2.0 * scale;
    ctx.stroke();

    // Abdomen fill with upper-left lighting gradient
    const abHead = centerPts[0];
    const abTail = centerPts[abSteps];
    const abGrad = ctx.createLinearGradient(abHead.x, abHead.y - 6 * scale, abHead.x, abTail.y + 6 * scale);
    abGrad.addColorStop(0, '#3D343A');
    abGrad.addColorStop(0.55, '#1E191D');
    abGrad.addColorStop(1, '#100D10');
    smoothPath(ctx, abOutline, true);
    ctx.fillStyle = abGrad;
    ctx.fill();

    // Subtle segmental bands clipped to abdomen
    ctx.save();
    smoothPath(ctx, abOutline, true);
    ctx.clip();
    ctx.strokeStyle = 'rgba(235, 195, 150, 0.25)';
    ctx.lineWidth = 1.2 * scale;
    for (let i = 2; i < abSteps; i += 2) {
      const c = centerPts[i];
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, 2.2 * scale, 5.2 * scale, -0.35, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // Thorax
    const th0 = project(-5, 0, 1.5);
    const th1 = project(11, 0, 3.0);
    const thCx = (th0.x + th1.x) * 0.5;
    const thCy = (th0.y + th1.y) * 0.5;
    const thAng = Math.atan2(th1.y - th0.y, th1.x - th0.x);

    ctx.strokeStyle = 'rgba(255, 248, 235, 0.48)';
    ctx.lineWidth = 2.0 * scale;
    ctx.beginPath();
    ctx.ellipse(thCx, thCy, 11.2 * scale, 6.8 * scale, thAng, 0, Math.PI * 2);
    ctx.stroke();

    const thGrad = ctx.createRadialGradient(
      thCx - 2 * scale, thCy - 3 * scale, 1 * scale,
      thCx, thCy, 12 * scale
    );
    thGrad.addColorStop(0, '#4A3F47');
    thGrad.addColorStop(0.6, '#211B1F');
    thGrad.addColorStop(1, '#120E11');
    ctx.fillStyle = thGrad;
    fillEllipse(ctx, thCx, thCy, 11.0 * scale, 6.6 * scale, thAng);

    // Subtle pale thoracic spots
    ctx.fillStyle = '#EAE0D2';
    const ts1 = project(3, -2.5, 5.5);
    const ts2 = project(7, -2.0, 5.8);
    fillEllipse(ctx, ts1.x, ts1.y, 1.1 * scale, 0.9 * scale, 0);
    fillEllipse(ctx, ts2.x, ts2.y, 1.0 * scale, 0.8 * scale, 0);

    // Near-side tucked legs
    drawLeg(-1, 6, 0.1);
    drawLeg(-1, 1, 0.35);

    // Far antenna
    drawAntenna(1);

    // Head & compound eye
    const head = project(14.5, 0, 3.8);
    ctx.strokeStyle = 'rgba(255, 248, 235, 0.45)';
    ctx.lineWidth = 1.8 * scale;
    ctx.beginPath();
    ctx.arc(head.x, head.y, 4.4 * scale, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#1C171B';
    fillEllipse(ctx, head.x, head.y, 4.3 * scale, 4.0 * scale, thAng);

    // Compound eye highlight
    const eye = project(15.2, -2.4, 4.0);
    ctx.fillStyle = '#33282E';
    fillEllipse(ctx, eye.x, eye.y, 2.3 * scale, 2.1 * scale, 0);
    ctx.fillStyle = 'rgba(255, 245, 225, 0.75)';
    fillEllipse(ctx, eye.x - 0.6 * scale, eye.y - 0.7 * scale, 0.8 * scale, 0.6 * scale, -0.4);

    // Near antenna
    drawAntenna(-1);
  }

  // Painter's order: far wing -> body -> near wing
  drawWingPair(1);
  drawBody();
  drawWingPair(-1);
}
