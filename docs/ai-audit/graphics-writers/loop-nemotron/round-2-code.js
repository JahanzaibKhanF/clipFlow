const GROUND_OFFSET = 45;
const CAT_HEIGHT = 175;
const LOOP_CYCLES = 2;

function draw(ctx, t, w, h) {
  // ---------- background ----------
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#161624');
  sky.addColorStop(1, '#22223a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const groundY = h - GROUND_OFFSET;
  const groundGrad = ctx.createLinearGradient(0, groundY, 0, h);
  groundGrad.addColorStop(0, '#3d3d4d');
  groundGrad.addColorStop(1, '#1a1a1a');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, groundY, w, h - groundY);

  // subtle ground texture drifting right
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = -1; i <= 2; i++) {
    const x = i * w * 0.5 + ((t / 3) * 140);
    ctx.beginPath();
    ctx.arc(x, groundY + 10, 18, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---------- cat placement ----------
  const catWidth = 230;
  const range = w + catWidth;
  let catX = (t / 3) * range - catWidth * 0.25;
  catX = ((catX % range) + range) % range - catWidth * 0.25;

  // base height so paws rest on the ground strip
  const catY = groundY - 112;

  ctx.save();
  ctx.translate(catX, catY);
  ctx.scale(CAT_HEIGHT / 175, CAT_HEIGHT / 175);

  // ---------- gait phase ----------
  const c = phase(t, 3 / LOOP_CYCLES) * 2 * Math.PI;
  const lp = ((c / (2 * Math.PI)) % 1 + 1) % 1; // 0..1 gait cycle

  // body mechanics: rise during suspension, dip during support
  const bodyBob = Math.cos(lp * 2 * Math.PI) * 7; // up when legs extended
  const bodyPitch = Math.sin(lp * 2 * Math.PI) * 0.05;
  const bodySurge = Math.sin(lp * 2 * Math.PI) * 3; // slight forward rush in support

  // ---------- contact shadow ----------
  const shadow = ctx.createRadialGradient(0, 100, 2, 0, 100, 40);
  shadow.addColorStop(0, 'rgba(0,0,0,0.30)');
  shadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(bodySurge, 102 + bodyBob * 0.5, 44 + Math.abs(Math.cos(lp * 2 * Math.PI)) * 10, 12, 0, 0, Math.PI * 2);
  ctx.fill();

  // ---------- palette ----------
  const TONE_FUR = '#c8a66b';
  const TONE_FUR_DARK = '#9a7444';
  const TONE_FUR_LIGHT = '#e8cf9f';
  const TONE_NOSE = '#5d2e1a';
  const TONE_EYE = '#111';
  const TONE_HIGHLIGHT = 'rgba(255,255,255,0.9)';

  // ---------- limb painter ----------
  function limb(x1, y1, x2, y2, width, tone) {
    ctx.save();
    ctx.translate(x1, y1);
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const ang = Math.atan2(dy, dx);
    ctx.rotate(ang);
    const grad = ctx.createLinearGradient(0, -width / 2, 0, width / 2);
    grad.addColorStop(0, tone);
    grad.addColorStop(1, tone === TONE_FUR ? TONE_FUR_DARK : '#7a5a34');
    ctx.fillStyle = grad;
    roundedLimb(ctx, 0, -width / 2, len, width / 2, width / 2);
    ctx.restore();
  }

  function paw(x, y, near) {
    ctx.fillStyle = near ? TONE_FUR_LIGHT : '#8a643a';
    ctx.beginPath();
    ctx.arc(x, y, near ? 6.5 : 5.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---------- two-segment leg ----------
  // lpLeg: 0..1 for this limb. stance [0,0.5]: paw on ground moving back under body.
  // swing [0.5,1]: paw lifts and swings forward.
  function leg(anchorX, anchorY, lpLeg, near) {
    const upperLen = 40;
    const lowerLen = 40;
    const reach = 30;
    const lift = 22;
    const groundPawY = 100;

    let pawX, pawY, onGround, kneeBend;

    if (lpLeg < 0.5) {
      // stance: paw planted, travels from front to back relative to body
      const stanceT = lpLeg / 0.5; // 0 -> 1
      pawX = anchorX + reach * (1 - 2 * stanceT); // +reach front -> -reach back
      pawY = groundPawY;
      onGround = true;
      kneeBend = 0.25 + 0.15 * Math.sin(stanceT * Math.PI);
    } else {
      // swing: paw lifts and swings from back to front
      const swingT = (lpLeg - 0.5) / 0.5; // 0 -> 1
      pawX = anchorX - reach + swingT * (2 * reach);
      pawY = groundPawY - lift * Math.sin(swingT * Math.PI);
      onGround = false;
      kneeBend = 0.6 + 0.3 * Math.sin(swingT * Math.PI);
    }

    // two-segment IK from anchor to paw
    const dx = pawX - anchorX;
    const dy = pawY - anchorY;
    const dist = Math.hypot(dx, dy);
    const maxReach = upperLen + lowerLen;
    const d = Math.min(dist, maxReach * 0.98);

    // angle from anchor to paw
    const baseAng = Math.atan2(dy, dx);

    // elbow/knee offset using law of cosines
    const cosElbow = (upperLen * upperLen + lowerLen * lowerLen - d * d) / (2 * upperLen * lowerLen);
    const elbow = Math.acos(Math.max(-1, Math.min(1, cosElbow))) * kneeBend;
    const cosBase = (upperLen * upperLen + d * d - lowerLen * lowerLen) / (2 * upperLen * d);
    const baseOffset = Math.acos(Math.max(-1, Math.min(1, cosBase)));

    // knee points behind the leg (cat legs bend backward)
    const kneeAng = baseAng + baseOffset + elbow * 0.5;
    const kneeX = anchorX + Math.cos(kneeAng) * upperLen;
    const kneeY = anchorY + Math.sin(kneeAng) * upperLen;

    const tone = near ? TONE_FUR : TONE_FUR_DARK;
    limb(anchorX, anchorY, kneeX, kneeY, 13, tone);
    limb(kneeX, kneeY, pawX, pawY, 11, tone);
    paw(pawX, pawY, near);

    return { x: pawX, y: pawY, onGround };
  }

  // ---------- tail ----------
  function drawTail() {
    const baseX = -58;
    const baseY = -12;
    const wag = Math.sin(lp * 2 * Math.PI + 1) * 0.45;
    const points = [
      { x: baseX, y: baseY },
      { x: baseX - 22 + Math.cos(wag) * 8, y: baseY + 12 + Math.sin(wag) * 6 },
      { x: baseX - 44 + Math.cos(wag + 0.8) * 12, y: baseY + 26 + Math.sin(wag + 0.8) * 8 },
      { x: baseX - 62 + Math.cos(wag + 1.6) * 16, y: baseY + 38 + Math.sin(wag + 1.6) * 10 },
    ];
    ctx.beginPath();
    smoothPath(ctx, points, false);
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.strokeStyle = TONE_FUR_DARK;
    ctx.stroke();
    ctx.beginPath();
    smoothPath(ctx, points, false);
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.strokeStyle = TONE_FUR;
    ctx.stroke();
  }

  // ---------- draw far side (behind body) ----------
  drawTail();

  // far legs: diagonal pairs offset by half cycle
  leg(-34, -18, (lp + 0.5) % 1, false); // far back
  leg(42, -14, lp, false);              // far front (diagonal with near back)

  // ---------- body ----------
  ctx.save();
  ctx.translate(bodySurge, bodyBob);
  ctx.rotate(bodyPitch);

  // torso bean
  ctx.beginPath();
  ctx.moveTo(-56, -42);
  ctx.bezierCurveTo(-70, -12, -28, 22, 52, 18);
  ctx.bezierCurveTo(82, 14, 72, -38, 48, -60);
  ctx.bezierCurveTo(30, -78, -12, -72, -56, -42);
  ctx.closePath();

  const bodyGrad = ctx.createLinearGradient(-40, -80, 50, 30);
  bodyGrad.addColorStop(0, TONE_FUR_LIGHT);
  bodyGrad.addColorStop(0.45, TONE_FUR);
  bodyGrad.addColorStop(1, TONE_FUR_DARK);
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // back highlight
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.beginPath();
  ctx.moveTo(-24, -52);
  ctx.bezierCurveTo(0, -46, 28, -40, 48, -38);
  ctx.bezierCurveTo(42, -48, 10, -56, -24, -52);
  ctx.fill();

  ctx.restore();

  // ---------- neck & head ----------
  const headBob = Math.sin(lp * 2 * Math.PI) * 2;
  const headX = 62 + Math.cos(lp * 2 * Math.PI) * 2;
  const headY = -62 + headBob;

  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(Math.sin(lp * 2 * Math.PI) * 0.12);

  // head shape
  ctx.beginPath();
  ctx.ellipse(0, 0, 24, 20, 0, 0, Math.PI * 2);
  ctx.fillStyle = TONE_FUR;
  ctx.fill();

  // snout
  ctx.beginPath();
  ctx.moveTo(16, -3);
  ctx.bezierCurveTo(28, -6, 32, 4, 24, 14);
  ctx.bezierCurveTo(18, 18, 10, 14, 6, 8);
  ctx.bezierCurveTo(2, 4, 14, -1, 16, -3);
  ctx.closePath();
  ctx.fillStyle = TONE_FUR_LIGHT;
  ctx.fill();
  // snout shading
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  ctx.beginPath();
  ctx.moveTo(16, -3);
  ctx.bezierCurveTo(28, -6, 32, 4, 24, 14);
  ctx.lineTo(16, -3);
  ctx.fill();

  // nose
  ctx.fillStyle = TONE_NOSE;
  ctx.beginPath();
  ctx.ellipse(26, 6, 5, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // mouth
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(24, 10);
  ctx.quadraticCurveTo(20, 14, 16, 12);
  ctx.stroke();

  // eye
  ctx.fillStyle = TONE_EYE;
  ctx.beginPath();
  ctx.ellipse(8, -5, 6.5, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = TONE_HIGHLIGHT;
  ctx.beginPath();
  ctx.arc(10, -7, 2, 0, Math.PI * 2);
  ctx.fill();

  // ears
  ctx.beginPath();
  ctx.moveTo(-7, -16);
  ctx.bezierCurveTo(-14, -32, -1, -30, 5, -16);
  ctx.closePath();
  ctx.fillStyle = TONE_FUR_DARK;
  ctx.fill();
  ctx.fillStyle = TONE_FUR_LIGHT;
  ctx.beginPath();
  ctx.moveTo(-4, -16);
  ctx.bezierCurveTo(-9, -26, -2, -24, 2, -16);
  ctx.fill();

  ctx.restore();

  // ---------- near side (on top of body) ----------
  leg(-34, -18, lp, true);   // near back
  leg(42, -14, (lp + 0.5) % 1, true); // near front (diagonal with far back)

  ctx.restore();
}
