// cycle: 0.75
function draw(ctx, t, w, h) {
  const stridePeriod = 0.75;
  const p = phase(t, stridePeriod);
  const tau = Math.PI * 2;

  // -------------------------------------------------------------
  // 1. ENVIRONMENT & PARALLAX BACKGROUND (Warm Sunset / Golden Hour)
  // -------------------------------------------------------------
  // Sky gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.78);
  skyGrad.addColorStop(0.0, '#1c1b3a');
  skyGrad.addColorStop(0.35, '#4b2548');
  skyGrad.addColorStop(0.65, '#a63d43');
  skyGrad.addColorStop(0.85, '#e06f38');
  skyGrad.addColorStop(1.0, '#f9ab55');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // Low Golden Sun
  const sunX = w * 0.72;
  const sunY = h * 0.50;
  const sunGlow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 180);
  sunGlow.addColorStop(0.0, 'rgba(255, 245, 210, 0.95)');
  sunGlow.addColorStop(0.2, 'rgba(255, 195, 110, 0.5)');
  sunGlow.addColorStop(0.5, 'rgba(230, 110, 60, 0.2)');
  sunGlow.addColorStop(1.0, 'rgba(230, 90, 50, 0.0)');
  ctx.fillStyle = sunGlow;
  fillEllipse(ctx, sunX, sunY, 180, 180, 0);

  ctx.fillStyle = '#fff9e8';
  fillEllipse(ctx, sunX, sunY, 26, 26, 0);

  // Parallax distant mountain ridge (slow scroll)
  const scrollFar = (t / 3.0) * w;
  ctx.fillStyle = '#3a1936';
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += 20) {
    const wx = (x + scrollFar * 0.3) % (w * 1.5);
    const my = h * 0.54 + Math.sin(wx * 0.012) * 22 + Math.cos(wx * 0.027) * 14;
    ctx.lineTo(x, my);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();

  // Midground rolling hills and silhouetted acacia/pine bushes
  const scrollMid = (t / 3.0) * w * 2.2;
  ctx.fillStyle = '#230f24';
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= w; x += 15) {
    const wx = (x + scrollMid * 0.6) % (w * 1.5);
    const hy = h * 0.63 + Math.sin(wx * 0.018) * 16 + Math.sin(wx * 0.04) * 8;
    ctx.lineTo(x, hy);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();

  // Ground plane & running track
  const groundY = h * 0.77;
  const groundGrad = ctx.createLinearGradient(0, groundY - 10, 0, h);
  groundGrad.addColorStop(0.0, '#2c121e');
  groundGrad.addColorStop(0.2, '#180a13');
  groundGrad.addColorStop(1.0, '#0a0308');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, groundY, w, h - groundY);

  // Streaking ground texture / speed lines
  const scrollNear = ((t * 800) % 120);
  ctx.strokeStyle = 'rgba(240, 140, 70, 0.18)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 9; i++) {
    const lineY = groundY + 6 + i * 8;
    const xOffset = (scrollNear * (1.2 + i * 0.25)) % 90;
    for (let lx = -100; lx < w + 100; lx += 90) {
      ctx.beginPath();
      ctx.moveTo(lx - xOffset, lineY);
      ctx.lineTo(lx - xOffset + 45 + i * 4, lineY);
      ctx.stroke();
    }
  }

  // -------------------------------------------------------------
  // 2. RUNNING GAIT & POSE COMPUTATION (Rotary Bounding Gallop)
  // -------------------------------------------------------------
  // Cycle stages:
  // p = 0.00: Full Extension (Airborne stretch, belly low, reach)
  // p = 0.25: Forelimb touchdown & spine flexion begins
  // p = 0.50: Full Flexion (Gathered airborne, spine arched high, legs tucked)
  // p = 0.75: Hindlimb touchdown & launch into extension

  const rad = p * tau;

  // Cat camera-relative surges (surges forward on thrust, recovers back)
  const surgeX = Math.sin(rad - 0.6) * 32;
  // Two vertical bounces per gallop cycle (high gathered flight, dip in extension)
  const surgeY = Math.sin(rad * 2 - 0.4) * 14 - 4;

  const catBaseX = w * 0.48 + surgeX;
  const catBaseY = groundY - 58 + surgeY;

  // Spine curvature & angle:
  // Spine bend: positive = arched upward (flexion), negative = swayback (extension)
  const spineArch = Math.cos(rad) * 0.42; 
  const bodyPitch = -Math.sin(rad) * 0.18; // tilt down during stretch, tilt up on thrust

  // Core skeleton coordinates (relative to catBaseX, catBaseY)
  // Pelvis / Hips
  const hipX = -46 + Math.cos(rad) * 8;
  const hipY = -spineArch * 22;

  // Mid spine
  const midX = -4;
  const midY = -12 - spineArch * 36;

  // Chest / Shoulder joint
  const chestX = 42 - Math.cos(rad) * 6;
  const chestY = -14 + spineArch * 12;

  // Head and Neck: reaches forward & down during stretch, tucks up in flexion
  const neckAngle = bodyPitch - 0.25 - spineArch * 0.4;
  const headDist = 34;
  const headX = chestX + Math.cos(neckAngle) * headDist + 16;
  const headY = chestY + Math.sin(neckAngle) * headDist - 16;

  // -------------------------------------------------------------
  // 3. LIMB KINEMATICS (Double-jointed feline limbs)
  // -------------------------------------------------------------
  // Forelimbs: Shoulder -> Elbow -> Carpus(Wrist) -> Front Paw
  function calcForeleg(phaseOffset) {
    const legPhase = (p + phaseOffset) % 1;
    const phi = legPhase * tau;
    // Shoulder blade glide
    const scaX = chestX + Math.cos(phi) * 6;
    const scaY = chestY + Math.sin(phi) * 4;

    // In stretch (phi ~ 0), leg reaches far forward. In gathered (phi ~ PI), elbow bends back.
    const reach = Math.sin(phi - 0.3);
    const elbowX = scaX + 8 + reach * 32;
    const elbowY = scaY + 28 - Math.max(0, -reach) * 16;

    const wristX = elbowX + 16 + reach * 38;
    const wristY = elbowY + 30 + Math.cos(phi) * 8;

    // Contact with ground
    let pawX = wristX + 12 + reach * 18;
    let pawY = wristY + 12;
    if (pawY > groundY - 4 - catBaseY) {
      pawY = groundY - 4 - catBaseY;
    }

    return { shoulder: { x: scaX, y: scaY }, elbow: { x: elbowX, y: elbowY }, wrist: { x: wristX, y: wristY }, paw: { x: pawX, y: pawY } };
  }

  // Hindlimbs: Hip -> Stifle(Knee) -> Hock(Heel/Ankle) -> Back Paw
  function calcHindleg(phaseOffset) {
    const legPhase = (p + phaseOffset) % 1;
    const phi = legPhase * tau;
    
    // Knee moves forward during gathered, backward in thrust
    const reach = Math.sin(phi + 0.2);
    const kneeX = hipX + 18 - reach * 36;
    const kneeY = hipY + 32 - Math.max(0, reach) * 14;

    // Hock (cat's high backward-pointing ankle)
    const hockX = kneeX - 24 - reach * 34;
    const hockY = kneeY + 28 + Math.cos(phi) * 10;

    // Paw
    let pawX = hockX + 14 - reach * 22;
    let pawY = hockY + 26;
    if (pawY > groundY - 3 - catBaseY) {
      pawY = groundY - 3 - catBaseY;
    }

    return { hip: { x: hipX, y: hipY }, knee: { x: kneeX, y: kneeY }, hock: { x: hockX, y: hockY }, paw: { x: pawX, y: pawY } };
  }

  // Phase shifts for near vs far limbs (rotary gallop separation)
  const foreFar = calcForeleg(0.14);
  const foreNear = calcForeleg(0.0);
  const hindFar = calcHindleg(0.12);
  const hindNear = calcHindleg(0.0);

  // Tail motion (sinuous wave lagging behind hip)
  const tailBaseX = hipX - 16;
  const tailBaseY = hipY + 4;
  const tailNodes = [];
  const tailLen = 6;
  for (let i = 0; i <= tailLen; i++) {
    const tLag = p - i * 0.055;
    const wave = Math.sin(tLag * tau);
    const cosWave = Math.cos(tLag * tau);
    const tx = tailBaseX - i * 15 - cosWave * 6;
    const ty = tailBaseY - 10 - wave * (12 + i * 5) - (spineArch * 20);
    tailNodes.push({ x: tx, y: ty });
  }

  // -------------------------------------------------------------
  // 4. CONTACT SHADOWS & IMPACT DUST
  // -------------------------------------------------------------
  // Dynamic shadow on the ground underneath the cat
  const distFromGround = groundY - (catBaseY + (hipY + chestY) * 0.5);
  const shadowAlpha = Math.max(0.15, 0.65 - distFromGround * 0.007);
  const shadowWidth = 140 - distFromGround * 0.4;
  ctx.save();
  ctx.fillStyle = `rgba(18, 5, 14, ${shadowAlpha})`;
  fillEllipse(ctx, catBaseX + 6, groundY + 4, Math.max(20, shadowWidth), 10, 0);

  // Paw contact points dust
  [foreNear.paw, foreFar.paw, hindNear.paw, hindFar.paw].forEach((paw) => {
    const absPawY = catBaseY + paw.y;
    if (absPawY >= groundY - 7) {
      ctx.fillStyle = 'rgba(235, 140, 75, 0.45)';
      const dustX = catBaseX + paw.x - 8;
      fillEllipse(ctx, dustX, groundY - 2, 8 + Math.random() * 4, 3, 0);
      fillEllipse(ctx, dustX - 10, groundY - 4, 5, 2, -0.2);
    }
  });
  ctx.restore();

  // -------------------------------------------------------------
  // 5. DRAW CAT (Layered from far side to near side)
  // -------------------------------------------------------------
  ctx.save();
  ctx.translate(catBaseX, catBaseY);

  // Coat Palette: Rich Tawny/Copper Tabby with Gold Rim Light
  const farColor = '#3b1c19';
  const farDark = '#251010';
  const bodyBaseColor = '#803418';
  const bodyBellyColor = '#ba5a27';
  const bodyHighColor = '#f58d38';
  const rimLightColor = '#ffe294';

  // Helper: Draw limb segments with muscle tapered capsules
  function drawLimb(p1, p2, p3, p4, cMain, cRim, isFore) {
    ctx.strokeStyle = cMain;
    ctx.fillStyle = cMain;

    if (isFore) {
      // Scapula to Elbow
      roundedLimb(ctx, p1.x, p1.y, p2.x, p2.y, 14);
      // Forearm (Elbow to Wrist)
      roundedLimb(ctx, p2.x, p2.y, p3.x, p3.y, 10);
      // Paw / Digits
      roundedLimb(ctx, p3.x, p3.y, p4.x, p4.y, 8);
      fillEllipse(ctx, p4.x, p4.y, 6, 4, 0.2);
    } else {
      // Thigh (Hip to Knee) - thick muscular cat haunch
      roundedLimb(ctx, p1.x, p1.y, p2.x, p2.y, 18);
      // Crus (Knee to Hock)
      roundedLimb(ctx, p2.x, p2.y, p3.x, p3.y, 11);
      // Metatarsus to Paw
      roundedLimb(ctx, p3.x, p3.y, p4.x, p4.y, 8);
      fillEllipse(ctx, p4.x, p4.y, 6, 4, 0.1);
    }

    // Top rim light line
    if (cRim) {
      ctx.strokeStyle = cRim;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(p1.x - 1, p1.y - 2);
      ctx.lineTo(p2.x - 1, p2.y - 2);
      ctx.lineTo(p3.x, p3.y - 1);
      ctx.stroke();
    }
  }

  // A. FAR LIMBS (Darker, silhouetted behind body)
  drawLimb(hindFar.hip, hindFar.knee, hindFar.hock, hindFar.paw, farColor, null, false);
  drawLimb(foreFar.shoulder, foreFar.elbow, foreFar.wrist, foreFar.paw, farColor, null, true);

  // B. TAIL (Flowing bezier curve with follow-through)
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Shadow/main stroke
  ctx.strokeStyle = '#4e1e12';
  ctx.lineWidth = 9;
  smoothPath(ctx, tailNodes, false);
  ctx.stroke();
  // Inner body color
  ctx.strokeStyle = bodyBaseColor;
  ctx.lineWidth = 6;
  smoothPath(ctx, tailNodes, false);
  ctx.stroke();
  // Golden top highlight
  ctx.strokeStyle = rimLightColor;
  ctx.lineWidth = 2.2;
  smoothPath(ctx, tailNodes, false);
  ctx.stroke();
  ctx.restore();

  // C. TORSO & SPINE MASS (Flowing muscular contour)
  // Back contour from pelvis to neck
  const backPoints = [
    { x: hipX - 16, y: hipY + 12 },
    { x: hipX - 8, y: hipY - 14 },
    { x: midX, y: midY - 16 },
    { x: chestX - 4, y: chestY - 18 },
    { x: chestX + 22, y: chestY - 12 },
    { x: headX - 6, y: headY + 4 }
  ];

  // Belly contour
  const bellyYDrop = 22 + Math.max(0, -spineArch) * 10;
  const bellyPoints = [
    { x: headX - 8, y: headY + 14 },
    { x: chestX + 16, y: chestY + 16 },
    { x: chestX - 8, y: chestY + 18 },
    { x: midX, y: midY + bellyYDrop },
    { x: hipX + 8, y: hipY + 18 },
    { x: hipX - 16, y: hipY + 12 }
  ];

  // Full torso outline
  ctx.beginPath();
  ctx.moveTo(backPoints[0].x, backPoints[0].y);
  for (let i = 1; i < backPoints.length; i++) {
    const xc = (backPoints[i - 1].x + backPoints[i].x) / 2;
    const yc = (backPoints[i - 1].y + backPoints[i].y) / 2;
    ctx.quadraticCurveTo(backPoints[i - 1].x, backPoints[i - 1].y, xc, yc);
  }
  ctx.lineTo(backPoints[backPoints.length - 1].x, backPoints[backPoints.length - 1].y);
  for (let i = 0; i < bellyPoints.length; i++) {
    const prev = i === 0 ? backPoints[backPoints.length - 1] : bellyPoints[i - 1];
    const curr = bellyPoints[i];
    const xc = (prev.x + curr.x) / 2;
    const yc = (prev.y + curr.y) / 2;
    ctx.quadraticCurveTo(prev.x, prev.y, xc, yc);
  }
  ctx.closePath();

  // Torso gradient fill
  const torsoGrad = ctx.createLinearGradient(midX, midY - 20, midX + 8, midY + 30);
  torsoGrad.addColorStop(0.0, bodyHighColor);
  torsoGrad.addColorStop(0.4, bodyBaseColor);
  torsoGrad.addColorStop(0.85, bodyBellyColor);
  torsoGrad.addColorStop(1.0, farDark);
  ctx.fillStyle = torsoGrad;
  ctx.fill();

  // Tabby stripes along spine and ribcage
  ctx.save();
  ctx.strokeStyle = 'rgba(60, 20, 14, 0.45)';
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  for (let s = -2; s <= 2; s++) {
    const sx = midX + s * 14;
    const sy = midY - 14 + Math.abs(s) * 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(sx + 3, sy + 16, sx - 4, sy + 28);
    ctx.stroke();
  }
  ctx.restore();

  // Golden rim light along the back curve
  ctx.save();
  ctx.strokeStyle = rimLightColor;
  ctx.lineWidth = 3.0;
  ctx.beginPath();
  ctx.moveTo(backPoints[0].x, backPoints[0].y);
  for (let i = 1; i < backPoints.length; i++) {
    const xc = (backPoints[i - 1].x + backPoints[i].x) / 2;
    const yc = (backPoints[i - 1].y + backPoints[i].y) / 2;
    ctx.quadraticCurveTo(backPoints[i - 1].x, backPoints[i - 1].y, xc, yc);
  }
  ctx.stroke();
  ctx.restore();

  // D. NEAR FORELIMB & SHOULDER MUSCLE
  // Shoulder bulge on chest
  ctx.fillStyle = bodyBaseColor;
  fillEllipse(ctx, chestX + 4, chestY + 2, 17, 13, 0.4);
  drawLimb(foreNear.shoulder, foreNear.elbow, foreNear.wrist, foreNear.paw, bodyBaseColor, rimLightColor, true);

  // E. NEAR HINDLIMB & POWERFUL HIP HAUNCH
  // Broad feline thigh muscle
  ctx.fillStyle = bodyBaseColor;
  fillEllipse(ctx, hipX + 4, hipY + 4, 21, 16, -0.3);
  drawLimb(hindNear.hip, hindNear.knee, hindNear.hock, hindNear.paw, bodyBaseColor, rimLightColor, false);

  // F. HEAD, EARS, MUZZLE & FACE
  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(neckAngle * 0.4);

  // Far Ear (slightly darker, aerodynamic layback)
  ctx.fillStyle = '#481c15';
  ctx.beginPath();
  ctx.moveTo(-6, -14);
  ctx.lineTo(-24, -28);
  ctx.lineTo(-14, -8);
  ctx.closePath();
  ctx.fill();

  // Cranium & Cheek
  const headGrad = ctx.createRadialGradient(4, -4, 4, 0, 0, 22);
  headGrad.addColorStop(0.0, bodyHighColor);
  headGrad.addColorStop(0.6, bodyBaseColor);
  headGrad.addColorStop(1.0, '#36140f');
  ctx.fillStyle = headGrad;
  fillEllipse(ctx, 0, 0, 18, 14, 0.1);

  // Muzzle & Chin
  ctx.fillStyle = '#e8a068';
  fillEllipse(ctx, 13, 4, 9, 6, 0.15);
  // Nose leather
  ctx.fillStyle = '#f07470';
  fillEllipse(ctx, 20, 2, 2.5, 2, 0);

  // Near Ear
  ctx.fillStyle = bodyBaseColor;
  ctx.beginPath();
  ctx.moveTo(2, -10);
  ctx.lineTo(-14, -30);
  ctx.lineTo(-2, -8);
  ctx.closePath();
  ctx.fill();

  // Ear interior warm pink/salmon glow
  ctx.fillStyle = '#e57a62';
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.lineTo(-11, -26);
  ctx.lineTo(-3, -10);
  ctx.closePath();
  ctx.fill();

  // Ear rim light
  ctx.strokeStyle = rimLightColor;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(2, -10);
  ctx.lineTo(-14, -30);
  ctx.stroke();

  // Glowing Focused Eye (Predatory / determined forward gaze)
  ctx.fillStyle = '#ffdf4a';
  ctx.beginPath();
  ctx.moveTo(5, -4);
  ctx.quadraticCurveTo(11, -9, 14, -4);
  ctx.quadraticCurveTo(10, 0, 5, -4);
  ctx.fill();

  // Slit pupil
  ctx.fillStyle = '#1a0505';
  fillEllipse(ctx, 10, -4, 1.3, 3.2, 0.1);

  // Eye specular glint
  ctx.fillStyle = '#ffffff';
  fillEllipse(ctx, 11, -5, 0.9, 0.9, 0);

  // Sleek Whiskers (Drifting back with high-speed wind)
  ctx.strokeStyle = 'rgba(255, 245, 220, 0.85)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  // Top whisker
  ctx.moveTo(15, 3);
  ctx.quadraticCurveTo(24, 4, 38, -1);
  // Mid whisker
  ctx.moveTo(16, 5);
  ctx.quadraticCurveTo(26, 7, 40, 5);
  // Low whisker
  ctx.moveTo(14, 7);
  ctx.quadraticCurveTo(22, 11, 35, 12);
  ctx.stroke();

  // Head rim light
  ctx.strokeStyle = rimLightColor;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.arc(0, -2, 15, -Math.PI * 0.8, -Math.PI * 0.15);
  ctx.stroke();

  ctx.restore(); // end head

  ctx.restore(); // end catBase translate

  // -------------------------------------------------------------
  // 6. FOREGROUND SILHOUETTES & FLYING EMBERS / DUST
  // -------------------------------------------------------------
  // Fast scrolling silhouette grass tufts in very front (cinematic depth)
  const fgScroll = (t * 680) % 70;
  ctx.fillStyle = '#080206';
  for (let gx = -60; gx < w + 60; gx += 38) {
    const xPos = gx - fgScroll;
    const bladeH = 24 + ((gx * 17) % 22);
    ctx.beginPath();
    ctx.moveTo(xPos, h);
    ctx.quadraticCurveTo(xPos - 8, h - bladeH * 0.6, xPos - 14, h - bladeH);
    ctx.quadraticCurveTo(xPos - 5, h - bladeH * 0.5, xPos + 4, h);
    ctx.fill();
  }

  // Floating warm dust motes catching the golden sunset
  for (let i = 0; i < 16; i++) {
    const seed = i * 137.5;
    const moteSpeed = 120 + (seed % 90);
    const mx = (w + 100 - ((t * moteSpeed + seed * 4) % (w + 120))) % w;
    const my = h * 0.42 + (Math.sin(seed + t * 4) * 55) + (i * 9) % (h * 0.4);
    const mSize = 1.2 + (seed % 2.2);
    const mAlpha = 0.35 + Math.sin(t * 3 + seed) * 0.25;
    ctx.fillStyle = `rgba(255, 210, 130, ${Math.max(0.1, mAlpha)})`;
    fillEllipse(ctx, mx, my, mSize, mSize * 0.7, 0.4);
  }

  // Vignette & subtle warm atmospheric bloom
  const vigGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.35, w * 0.5, h * 0.5, w * 0.72);
  vigGrad.addColorStop(0.0, 'rgba(0,0,0,0)');
  vigGrad.addColorStop(1.0, 'rgba(18, 4, 16, 0.45)');
  ctx.fillStyle = vigGrad;
  ctx.fillRect(0, 0, w, h);
}
