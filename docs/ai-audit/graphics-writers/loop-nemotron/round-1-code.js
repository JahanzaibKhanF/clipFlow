const GROUND_OFFSET = 45;       // distance from bottom edge to ground line
const CAT_HEIGHT = 175;         // subject takes about half the frame height
const LOOP_CYCLES = 2;          // two full gait cycles per 3-second loop

function draw(ctx, t, w, h) {
  // ---------- background ----------
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#1a1a2e');
  sky.addColorStop(1, '#252545');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const groundY = h - GROUND_OFFSET;
  const groundGrad = ctx.createLinearGradient(0, groundY, 0, h);
  groundGrad.addColorStop(0, '#3a3a4a');
  groundGrad.addColorStop(1, '#1a1a1a');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, groundY, w, h - groundY);

  // subtle ground texture
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  for (let i = -1; i <= 1; i++) {
    const x = i * w * 0.5;
    ctx.beginPath();
    ctx.arc(x + (t / 3) * 120, groundY + 12, 20, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---------- cat placement (runs across, seamlessly wraps) ----------
  const catWidth = 220;
  const range = w + catWidth;
  let catX = (t / 3) * range - catWidth / 2;
  catX = ((catX % range) + range) % range - catWidth / 2;
  const catY = groundY - CAT_HEIGHT * 0.52;

  ctx.save();
  ctx.translate(catX, catY);
  ctx.scale(CAT_HEIGHT / 175, CAT_HEIGHT / 175);

  // ---------- animation phase ----------
  const c = phase(t, 3 / LOOP_CYCLES) * 2 * Math.PI; // gait phase

  // body mass bob & pitch (weight shifts)
  const bodyBob = Math.sin(c) * 9;
  const bodyPitch = Math.sin(c) * 0.08;

  // light comes from upper left
  const lightDir = { x: -0.6, y: -0.8 };

  // ---------- draw shadow (contact with ground) ----------
  const footY = 118 + bodyBob;
  const shadowSpread = 30 + Math.cos(c) * 8;
  const shadow = ctx.createRadialGradient(0, footY, 0, 0, footY, shadowSpread);
  shadow.addColorStop(0, 'rgba(0,0,0,0.28)');
  shadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(0, footY, shadowSpread, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  // ---------- helpers for this drawing ----------
  const TONE_FUR = '#c8a66b';
  const TONE_FUR_DARK = '#a67c4a';
  const TONE_FUR_LIGHT = '#e8cf9f';
  const TONE_NOSE = '#5d2e1a';
  const TONE_EYE = '#111';
  const TONE_HIGHLIGHT = 'rgba(255,255,255,0.85)';

  function limb(x1, y1, x2, y2, width, tone) {
    ctx.save();
    ctx.translate(x1, y1);
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy);
    const ang = Math.atan2(dy, dx);
    ctx.rotate(ang);
    const grad = ctx.createLinearGradient(0, -width / 2, 0, width / 2);
    grad.addColorStop(0, tone);
    grad.addColorStop(1, tone === TONE_FUR ? TONE_FUR_DARK : TONE_FUR_LIGHT);
    ctx.fillStyle = grad;
    roundedLimb(ctx, 0, -width / 2, len, width / 2, width / 2);
    ctx.restore();
  }

  function leg(anchorX, anchorY, phaseOffset, near) {
    const lp = ((c / (2 * Math.PI) + phaseOffset) % 1 + 1) % 1;
    const shoulderAngle = Math.cos(lp * 2 * Math.PI) * 0.75; // from vertical, + = forward
    const stretch = 0.35 + 0.15 * Math.sin(lp * 2 * Math.PI);
    const upperLen = 42, lowerLen = 42;

    const upperX = anchorX + Math.sin(shoulderAngle) * upperLen;
    const upperY = anchorY + Math.cos(shoulderAngle) * upperLen;

    // knee bends more during swing recovery
    const kneeBend = 0.55 + 0.45 * Math.max(0, Math.sin(lp * 2 * Math.PI));
    const lowerRel = shoulderAngle + (lp > 0.5 ? kneeBend : -0.25);
    const footX = upperX + Math.sin(lowerRel) * lowerLen;
    const footY = upperY + Math.cos(lowerRel) * lowerLen;

    const tone = near ? TONE_FUR : TONE_FUR_DARK;

    // far leg drawn first (behind body), near leg drawn after body
    limb(anchorX, anchorY, upperX, upperY, 14, tone);
    limb(upperX, upperY, footX, footY, 12, tone);

    // paw
    ctx.fillStyle = tone === TONE_FUR ? TONE_FUR_LIGHT : '#8a643a';
    ctx.beginPath();
    ctx.arc(footX, footY, near ? 7 : 6, 0, Math.PI * 2);
    ctx.fill();

    return { x: footX, y: footY, onGround: lp < 0.45 || lp > 0.85 };
  }

  // ---------- tail ----------
  function drawTail() {
    const tx = -42, ty = -40;
    const wag = Math.sin(c + 0.5) * 0.5;
    const points = [
      { x: tx, y: ty },
      { x: tx - 20 + Math.cos(c) * 12, y: ty + 10 + Math.sin(c) * 8 },
      { x: tx - 45 + Math.cos(c + 1) * 18, y: ty + 22 + Math.sin(c + 1) * 10 },
      { x: tx - 60 + Math.cos(c + 2) * 22, y: ty + 30 + Math.sin(c + 2) * 12 },
    ];
    ctx.beginPath();
    smoothPath(ctx, points, false);
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.strokeStyle = TONE_FUR_DARK;
    ctx.stroke();

    ctx.beginPath();
    smoothPath(ctx, points, false);
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.strokeStyle = TONE_FUR;
    ctx.stroke();
  }

  // ---------- draw far side limbs first ----------
  drawTail();

  // far legs (offset phases, behind body)
  leg(-30, -55, 0.25, false); // far back
  leg(38, -50, 0.75, false);  // far front

  // ---------- body mass ----------
  ctx.save();
  ctx.translate(0, bodyBob);
  ctx.rotate(bodyPitch);

  // torso: long organic bean
  ctx.beginPath();
  ctx.moveTo(-48, -70);
  ctx.bezierCurveTo(-60, -30, -30, 10, 50, 5);
  ctx.bezierCurveTo(85, 0, 70, -50, 40, -85);
  ctx.bezierCurveTo(20, -100, -20, -95, -48, -70);
  ctx.closePath();

  const bodyGrad = ctx.createLinearGradient(-40, -90, 60, 10);
  bodyGrad.addColorStop(0, TONE_FUR_LIGHT);
  bodyGrad.addColorStop(0.5, TONE_FUR);
  bodyGrad.addColorStop(1, TONE_FUR_DARK);
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // lighter highlight on top of back
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(-30, -78);
  ctx.bezierCurveTo(-10, -70, 30, -62, 55, -58);
  ctx.bezierCurveTo(45, -72, 15, -80, -30, -78);
  ctx.fill();

  ctx.restore(); // end body mass transform

  // ---------- neck & head ----------
  const headX = 60 + Math.cos(c) * 2;
  const headY = -95 + Math.sin(c * 0.5) * 2;

  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(Math.sin(c) * 0.15);

  // head shape
  ctx.beginPath();
  ctx.ellipse(0, 0, 26, 22, 0, 0, Math.PI * 2);
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // snout
  ctx.beginPath();
  ctx.moveTo(18, -4);
  ctx.bezierCurveTo(30, -6, 34, 6, 26, 14);
  ctx.bezierCurveTo(20, 18, 12, 14, 8, 8);
  ctx.bezierCurveTo(4, 4, 16, -2, 18, -4);
  ctx.closePath();
  ctx.fillStyle = TONE_FUR_LIGHT;
  ctx.fill();

  // nose
  ctx.fillStyle = TONE_NOSE;
  ctx.beginPath();
  ctx.ellipse(28, 6, 5, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // mouth line
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(26, 10);
  ctx.quadraticCurveTo(22, 14, 18, 12);
  ctx.stroke();

  // eye
  ctx.fillStyle = TONE_EYE;
  ctx.beginPath();
  ctx.ellipse(10, -6, 7, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = TONE_HIGHLIGHT;
  ctx.beginPath();
  ctx.arc(12, -8, 2.2, 0, Math.PI * 2);
  ctx.fill();

  // ear
  ctx.beginPath();
  ctx.moveTo(-8, -18);
  ctx.bezierCurveTo(-16, -34, -2, -32, 6, -18);
  ctx.closePath();
  ctx.fillStyle = TONE_FUR_DARK;
  ctx.fill();
  ctx.fillStyle = TONE_FUR_LIGHT;
  ctx.beginPath();
  ctx.moveTo(-5, -18);
  ctx.bezierCurveTo(-10, -28, -3, -26, 2, -18);
  ctx.fill();

  ctx.restore();

  // ---------- near side limbs (on top of body) ----------
  leg(-30, -55, 0.0, true);  // near back
  leg(38, -50, 0.5, true);   // near front

  ctx.restore();
}
