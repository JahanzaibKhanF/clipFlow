// cycle: 0.75
function draw(ctx, t, w, h) {
  const cycle = 0.75;
  const p = (t % cycle) / cycle;
  const phi = p * Math.PI * 2;
  const loopT = t / 3.0; // 0..1 over full 3-second loop for global elements

  // ----------------------------------------------------
  // 1. SKY & DRAMATIC TWILIGHT PALETTE
  // ----------------------------------------------------
  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  skyGrad.addColorStop(0.0, '#0a0d1a'); // midnight ink
  skyGrad.addColorStop(0.35, '#1e1133'); // deep violet
  skyGrad.addColorStop(0.65, '#5c1d42'); // crimson plum
  skyGrad.addColorStop(0.85, '#b84233'); // blazing terracotta
  skyGrad.addColorStop(1.0, '#e58b38'); // warm amber horizon
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // Distant giant glowing harvest moon / sun
  const moonX = w * 0.68;
  const moonY = h * 0.42;
  const moonR = 85;

  const moonGlow = ctx.createRadialGradient(moonX, moonY, moonR * 0.2, moonX, moonY, moonR * 2.2);
  moonGlow.addColorStop(0, 'rgba(255, 235, 180, 0.45)');
  moonGlow.addColorStop(0.5, 'rgba(235, 110, 60, 0.15)');
  moonGlow.addColorStop(1, 'rgba(235, 80, 50, 0)');
  ctx.fillStyle = moonGlow;
  ctx.beginPath();
  ctx.arc(moonX, moonY, moonR * 2.2, 0, Math.PI * 2);
  ctx.fill();

  const moonBody = ctx.createRadialGradient(moonX - 20, moonY - 20, 10, moonX, moonY, moonR);
  moonBody.addColorStop(0, '#fff6db');
  moonBody.addColorStop(0.7, '#f7c468');
  moonBody.addColorStop(1.0, '#df6338');
  ctx.fillStyle = moonBody;
  ctx.beginPath();
  ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
  ctx.fill();

  // Distant mist over rooftops
  const mistGrad = ctx.createLinearGradient(0, h * 0.5, 0, h * 0.78);
  mistGrad.addColorStop(0, 'rgba(92, 29, 66, 0)');
  mistGrad.addColorStop(0.5, 'rgba(184, 66, 51, 0.2)');
  mistGrad.addColorStop(1, 'rgba(229, 139, 56, 0.4)');
  ctx.fillStyle = mistGrad;
  ctx.fillRect(0, h * 0.5, w, h * 0.28);

  // ----------------------------------------------------
  // 2. PARALLAX ROOFTOPS & TELEGRAPH LINES (SCROLLING SPEED)
  // ----------------------------------------------------
  const groundSpeed = 380; // px/sec
  const roofY = h * 0.77;

  // Distant layer: Pagodas & silhouettes (scrolling slow)
  const distScroll = (t * groundSpeed * 0.25) % w;
  ctx.fillStyle = '#140c22';
  for (let copy = -1; copy <= 1; copy++) {
    const ox = copy * w - distScroll;
    ctx.beginPath();
    ctx.moveTo(ox + 20, roofY - 20);
    ctx.lineTo(ox + 80, roofY - 70);
    ctx.lineTo(ox + 100, roofY - 60);
    ctx.lineTo(ox + 160, roofY - 110);
    ctx.lineTo(ox + 210, roofY - 30);
    ctx.lineTo(ox + 300, roofY - 80);
    ctx.lineTo(ox + 380, roofY - 25);
    ctx.lineTo(ox + 460, roofY - 95);
    ctx.lineTo(ox + 520, roofY - 60);
    ctx.lineTo(ox + 600, roofY - 120);
    ctx.lineTo(ox + w + 20, roofY - 20);
    ctx.lineTo(ox + w + 20, roofY + 40);
    ctx.lineTo(ox + 20, roofY + 40);
    ctx.closePath();
    ctx.fill();
  }

  // Midground: Rooftops, chimney silhouettes
  const midScroll = (t * groundSpeed * 0.55) % 240;
  ctx.fillStyle = '#100719';
  for (let x = -240; x < w + 240; x += 240) {
    const rx = x - midScroll;
    ctx.beginPath();
    ctx.moveTo(rx, roofY - 5);
    ctx.lineTo(rx + 60, roofY - 45);
    ctx.lineTo(rx + 80, roofY - 45);
    ctx.lineTo(rx + 80, roofY - 60);
    ctx.lineTo(rx + 95, roofY - 60);
    ctx.lineTo(rx + 95, roofY - 45);
    ctx.lineTo(rx + 170, roofY - 15);
    ctx.lineTo(rx + 240, roofY - 5);
    ctx.lineTo(rx + 240, roofY + 50);
    ctx.lineTo(rx, roofY + 50);
    ctx.closePath();
    ctx.fill();
  }

  // Telegraph wires slicing through sky with gentle curve
  ctx.strokeStyle = 'rgba(25, 12, 35, 0.7)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 3; i++) {
    const wy = h * 0.35 + i * 16;
    ctx.beginPath();
    ctx.moveTo(0, wy - 8);
    ctx.quadraticCurveTo(w * 0.5, wy + 16, w, wy - 4);
    ctx.stroke();
  }

  // Main Running Roof / Ridge
  const ridgeScroll = (t * groundSpeed) % 60;
  ctx.fillStyle = '#0a0312';
  ctx.fillRect(0, roofY, w, h - roofY);

  // Roof tile rim highlight (light skimming across top edge of tiles)
  ctx.strokeStyle = '#e07842';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, roofY);
  ctx.lineTo(w, roofY);
  ctx.stroke();

  // Roof tile scallops
  ctx.strokeStyle = '#3a132e';
  ctx.lineWidth = 1.8;
  for (let tx = -60; tx < w + 60; tx += 20) {
    const curX = tx - ridgeScroll;
    ctx.beginPath();
    ctx.arc(curX, roofY + 8, 9, Math.PI, 0, true);
    ctx.stroke();
    // vertical seam
    ctx.beginPath();
    ctx.moveTo(curX + 9, roofY + 8);
    ctx.lineTo(curX + 6, roofY + 35);
    ctx.stroke();
  }

  // ----------------------------------------------------
  // 3. RUNNING FELINE ANATOMY & KINEMATICS (ROTARY GALLOP)
  // ----------------------------------------------------
  // Center of mass: Cat surges slightly forward/backward as it bounds
  const catX = w * 0.5 + Math.sin(phi - 0.4) * 18;

  // Gallop has two aerial peaks: extended suspension (phi ~ 0) & gathered suspension (phi ~ PI)
  // And two lower dips where feet plant and launch:
  const catBaseY = roofY - 14;
  const spineBounce = -Math.abs(Math.sin(phi)) * 28 - Math.cos(2 * phi) * 6;
  const catY = catBaseY + spineBounce;

  // Spine flexion: + convex (arched up, gathered), - concave (swayed, extended)
  // Extreme cat spinal elasticity:
  const arch = Math.sin(phi - 0.4); // +1 gathered, -1 extended
  const spineLength = 88 - arch * 22; // shrinks when arched, lengthens when stretched
  const pitch = -Math.cos(phi - 0.2) * 0.24; // body angle tilting up/down

  // Ribcage / Chest position (front anchor)
  const chestX = catX + Math.cos(pitch) * (spineLength * 0.46);
  const chestY = catY + Math.sin(pitch) * (spineLength * 0.46);

  // Pelvis / Haunch position (rear anchor)
  const pelvisX = catX - Math.cos(pitch) * (spineLength * 0.54);
  const pelvisY = catY - Math.sin(pitch) * (spineLength * 0.54);

  // Contact Shadow on roof (shrinks and diffuses when high in air)
  const shadowDist = roofY - catY;
  const shadowAlpha = Math.max(0.12, 0.65 - shadowDist * 0.012);
  const shadowScale = Math.max(0.6, 1.3 - shadowDist * 0.01);
  ctx.save();
  ctx.fillStyle = `rgba(5, 1, 10, ${shadowAlpha})`;
  ctx.beginPath();
  ctx.ellipse(catX - 6, roofY + 1, (spineLength * 0.7) * shadowScale, 7 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Color & Lighting Palette for Cat:
  // Sleek black cat with rich warm backlight from horizon/moon:
  // Far side: very dark warm charcoal-violet
  // Near side: deep rich violet-black with amber-gold rim lighting
  const colFarLimb = '#0e0817';
  const colNearLimb = '#190e24';
  const colNearBody = '#1c102a';
  const colRim = '#ffc86b';
  const colSoftRim = '#df623a';

  // --- HELPER: Smooth continuous tapered shape along curve ---
  function drawTaperedPolygon(ctx, points, widths, fillStyle, strokeStyle, strokeW = 0) {
    if (points.length < 2) return;
    const leftPts = [];
    const rightPts = [];

    for (let i = 0; i < points.length; i++) {
      let dx, dy;
      if (i === 0) {
        dx = points[1].x - points[0].x;
        dy = points[1].y - points[0].y;
      } else if (i === points.length - 1) {
        dx = points[i].x - points[i - 1].x;
        dy = points[i].y - points[i - 1].y;
      } else {
        dx = points[i + 1].x - points[i - 1].x;
        dy = points[i + 1].y - points[i - 1].y;
      }
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const w = widths[i] * 0.5;

      leftPts.push({ x: points[i].x + nx * w, y: points[i].y + ny * w });
      rightPts.push({ x: points[i].x - nx * w, y: points[i].y - ny * w });
    }

    ctx.beginPath();
    ctx.moveTo(leftPts[0].x, leftPts[0].y);
    for (let i = 1; i < leftPts.length; i++) {
      const prev = leftPts[i - 1];
      const curr = leftPts[i];
      ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
    }
    ctx.lineTo(leftPts[leftPts.length - 1].x, leftPts[leftPts.length - 1].y);

    // round tip at end
    const lastR = rightPts[rightPts.length - 1];
    ctx.lineTo(lastR.x, lastR.y);

    for (let i = rightPts.length - 2; i >= 0; i--) {
      const prev = rightPts[i + 1];
      const curr = rightPts[i];
      ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
    }
    ctx.closePath();

    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    if (strokeStyle && strokeW > 0) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = strokeW;
      ctx.stroke();
    }
  }

  // --- LIMB KINEMATICS COMPUTATION ---
  // Forelegs: Shoulder -> Elbow -> Wrist (carpus) -> Paw
  // Cat foreleg motion: strikes at p ~ 0.15, extends forward at p ~ 0.9, sweeps back at p ~ 0.35
  function getForelegJoints(shoulderX, shoulderY, phaseShift) {
    const legP = (phi + phaseShift);
    // swing angle of upper arm
    const upperAngle = Math.PI * 0.45 + Math.sin(legP) * 0.85;
    const upperLen = 28;
    const elbowX = shoulderX + Math.cos(upperAngle) * upperLen;
    const elbowY = shoulderY + Math.sin(upperAngle) * upperLen;

    // forearm bends forward on impact, tucks back in gather
    const lowerAngle = upperAngle - 0.7 - Math.cos(legP - 0.3) * 0.95;
    const lowerLen = 27;
    const wristX = elbowX + Math.cos(lowerAngle) * lowerLen;
    const wristY = elbowY + Math.sin(lowerAngle) * lowerLen;

    // paw / toes extending or gripping
    const pawAngle = lowerAngle + 0.35 + Math.sin(legP) * 0.4;
    const pawX = wristX + Math.cos(pawAngle) * 11;
    const pawY = wristY + Math.sin(pawAngle) * 11;

    return [
      { x: shoulderX, y: shoulderY },
      { x: elbowX, y: elbowY },
      { x: wristX, y: wristY },
      { x: pawX, y: pawY }
    ];
  }

  // Hindlegs: Hip -> Stifle (Knee) -> Hock (Ankle pointing back) -> Metatarsus -> Paw
  // Cat hind leg pushes hard at p ~ 0.6..0.85, tucks far forward under belly at p ~ 0.3..0.5
  function getHindlegJoints(hipX, hipY, phaseShift) {
    const legP = (phi + phaseShift);
    // Thigh drives back and forward
    const thighAngle = Math.PI * 0.55 - Math.sin(legP - 0.2) * 0.95;
    const thighLen = 33;
    const kneeX = hipX + Math.cos(thighAngle) * thighLen;
    const kneeY = hipY + Math.sin(thighAngle) * thighLen;

    // Shin returns back towards hock
    const shinAngle = thighAngle - 1.25 + Math.sin(legP + 0.4) * 0.85;
    const shinLen = 32;
    const hockX = kneeX + Math.cos(shinAngle) * shinLen;
    const hockY = kneeY + Math.sin(shinAngle) * shinLen;

    // Metatarsus down to paw
    const footAngle = shinAngle + 1.4 - Math.cos(legP) * 0.65;
    const footLen = 24;
    const pawX = hockX + Math.cos(footAngle) * footLen;
    const pawY = hockY + Math.sin(footAngle) * footLen;

    return [
      { x: hipX, y: hipY },
      { x: kneeX, y: kneeY },
      { x: hockX, y: hockY },
      { x: pawX, y: pawY }
    ];
  }

  // Phase offsets for rotary gallop (front legs lead/trail, hind legs lead/trail)
  const foreNear = getForelegJoints(chestX + 6, chestY + 2, 0);
  const foreFar = getForelegJoints(chestX + 10, chestY - 2, 0.45);
  const hindNear = getHindlegJoints(pelvisX - 2, pelvisY + 1, 0.2);
  const hindFar = getHindlegJoints(pelvisX + 3, pelvisY - 3, 0.65);

  const foreWidths = [18, 12, 7.5, 6];
  const hindWidths = [24, 15, 8.5, 6.5];

  // ----------------------------------------------------
  // 4. DRAW FAR (BACKGROUND) LIMBS FIRST
  // ----------------------------------------------------
  drawTaperedPolygon(ctx, hindFar, hindWidths, colFarLimb);
  drawTaperedPolygon(ctx, foreFar, foreWidths, colFarLimb);

  // ----------------------------------------------------
  // 5. TAIL (FLOWING S-CURVE WITH SECONDARY WAVE MOTION)
  // ----------------------------------------------------
  const tailBaseX = pelvisX - 10;
  const tailBaseY = pelvisY - 6;
  const tailPoints = [{ x: tailBaseX, y: tailBaseY }];
  const tailWidths = [11, 9.5, 7.5, 5.5, 3.8, 2.5];
  const tailSegments = 5;
  let currTX = tailBaseX;
  let currTY = tailBaseY;

  // Running cat's tail streams behind, whipping like dynamic ribbon
  for (let i = 1; i <= tailSegments; i++) {
    const waveDelay = i * 0.45;
    const segAngle = Math.PI * 0.95 + Math.sin(phi - waveDelay) * 0.5 - (i * 0.18) + (arch * 0.2);
    const segLen = 17;
    currTX += Math.cos(segAngle) * segLen;
    currTY += Math.sin(segAngle) * segLen;
    tailPoints.push({ x: currTX, y: currTY });
  }

  drawTaperedPolygon(ctx, tailPoints, tailWidths, colNearLimb, colSoftRim, 1.0);

  // ----------------------------------------------------
  // 6. MAIN TORSO & SPINE (CONTINUOUS ORGANIC SILHOUETTE)
  // ----------------------------------------------------
  // Compute arched spine top curve and belly bottom curve
  const spineMidX = (chestX + pelvisX) * 0.5 - Math.sin(pitch) * (arch * 14);
  const spineMidY = (chestY + pelvisY) * 0.5 - Math.cos(pitch) * (arch * 16) - 10;

  const bellyMidX = spineMidX + Math.sin(pitch) * 12;
  const bellyMidY = spineMidY + 22 - (arch * 8);

  ctx.beginPath();
  // Start at pelvic top / rump
  ctx.moveTo(pelvisX - 14, pelvisY - 8);
  // Arched back curve to shoulders
  ctx.quadraticCurveTo(spineMidX, spineMidY, chestX + 6, chestY - 14);
  // Down neck and front of chest
  ctx.quadraticCurveTo(chestX + 22, chestY - 6, chestX + 16, chestY + 16);
  // Chest bottom / brisket
  ctx.quadraticCurveTo(chestX + 4, chestY + 20, chestX - 8, chestY + 15);
  // Belly tuck-up towards groin
  ctx.quadraticCurveTo(bellyMidX, bellyMidY, pelvisX - 4, pelvisY + 14);
  // Rump contour around haunch
  ctx.quadraticCurveTo(pelvisX - 18, pelvisY + 8, pelvisX - 14, pelvisY - 8);
  ctx.closePath();

  ctx.fillStyle = colNearBody;
  ctx.fill();

  // Subtle volume shading on body (deep underside shadow, amber rim on top of spine)
  const spineGrad = ctx.createLinearGradient(spineMidX, spineMidY - 10, spineMidX, bellyMidY + 10);
  spineGrad.addColorStop(0, 'rgba(255, 185, 90, 0.4)');
  spineGrad.addColorStop(0.25, 'rgba(223, 98, 58, 0.15)');
  spineGrad.addColorStop(0.7, 'rgba(10, 3, 18, 0)');
  spineGrad.addColorStop(1.0, 'rgba(8, 2, 14, 0.6)');
  ctx.fillStyle = spineGrad;
  ctx.fill();

  // Spine top rim stroke
  ctx.strokeStyle = colRim;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(pelvisX - 12, pelvisY - 8);
  ctx.quadraticCurveTo(spineMidX, spineMidY, chestX + 6, chestY - 14);
  ctx.stroke();

  // ----------------------------------------------------
  // 7. NEAR FORELEG & NEAR HINDLEG (OVER TORSO)
  // ----------------------------------------------------
  drawTaperedPolygon(ctx, hindNear, hindWidths, colNearLimb, colSoftRim, 1.2);
  drawTaperedPolygon(ctx, foreNear, foreWidths, colNearLimb, colRim, 1.4);

  // Powerful shoulder muscle mass overlay (scapula gliding rhythmically)
  const scapulaY = chestY - 6 + Math.sin(phi) * 4;
  ctx.fillStyle = '#221433';
  ctx.beginPath();
  ctx.ellipse(chestX + 4, scapulaY, 13, 8, pitch + 0.3, 0, Math.PI * 2);
  ctx.fill();

  // Thigh muscle definition on haunch
  ctx.fillStyle = '#211330';
  ctx.beginPath();
  ctx.ellipse(pelvisX - 3, pelvisY + 2, 16, 11, pitch - 0.4, 0, Math.PI * 2);
  ctx.fill();

  // ----------------------------------------------------
  // 8. NECK, HEAD, EARS, WHISKERS & EYE
  // ----------------------------------------------------
  // Head bobs forward with focused aerodynamic intent
  const headBobX = Math.cos(phi) * 4;
  const headBobY = Math.sin(phi - 0.2) * 5;
  const neckBaseX = chestX + 12;
  const neckBaseY = chestY - 10;
  const headX = neckBaseX + 22 + headBobX;
  const headY = neckBaseY - 12 + headBobY;
  const headAngle = pitch * 0.35 - 0.08;

  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(headAngle);

  // Neck throat connection
  ctx.beginPath();
  ctx.moveTo(-16, -4);
  ctx.quadraticCurveTo(-6, 12, -2, 15);
  ctx.lineTo(8, 8);
  ctx.quadraticCurveTo(0, -10, -14, -12);
  ctx.closePath();
  ctx.fillStyle = colNearBody;
  ctx.fill();

  // Far Ear (laid back aerodynamically)
  ctx.beginPath();
  ctx.moveTo(-10, -11);
  ctx.lineTo(-24, -20);
  ctx.lineTo(-15, -6);
  ctx.closePath();
  ctx.fillStyle = colFarLimb;
  ctx.fill();

  // Head Silhouette (sleek feline wedge: cheeks, snout, chin)
  ctx.beginPath();
  ctx.moveTo(-12, -8); // back of skull
  ctx.quadraticCurveTo(-4, -13, 6, -8); // brow
  ctx.lineTo(17, -2); // muzzle bridge
  ctx.quadraticCurveTo(20, 2, 18, 4); // nose tip
  ctx.lineTo(13, 6); // upper lip
  ctx.lineTo(7, 5); // chin
  ctx.quadraticCurveTo(-2, 8, -8, 4); // jaw / cheek
  ctx.quadraticCurveTo(-15, 0, -12, -8);
  ctx.closePath();
  ctx.fillStyle = colNearBody;
  ctx.fill();

  // Head rim light highlight
  ctx.strokeStyle = colRim;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-12, -8);
  ctx.quadraticCurveTo(-4, -13, 6, -8);
  ctx.lineTo(17, -2);
  ctx.stroke();

  // Near Ear (pointed, alert, streamlined)
  ctx.beginPath();
  ctx.moveTo(-5, -10);
  ctx.lineTo(-16, -26); // ear tip
  ctx.lineTo(-12, -6); // ear base
  ctx.closePath();
  ctx.fillStyle = colNearBody;
  ctx.fill();

  // Ear inner glow / edge rim
  ctx.strokeStyle = colRim;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(-5, -10);
  ctx.lineTo(-16, -26);
  ctx.stroke();

  // Inner ear warm pinkish tone
  ctx.fillStyle = '#63253b';
  ctx.beginPath();
  ctx.moveTo(-7, -11);
  ctx.lineTo(-14, -22);
  ctx.lineTo(-11, -8);
  ctx.closePath();
  ctx.fill();

  // Cat Eye: Glowing focused amber/gold almond with slit pupil
  const eyeX = 8;
  const eyeY = -4;
  ctx.save();
  ctx.translate(eyeX, eyeY);
  ctx.rotate(-0.1);

  // Eye socket shadow
  ctx.fillStyle = '#0a0312';
  ctx.beginPath();
  ctx.ellipse(0, 0, 5, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Glowing iris
  const eyeGrad = ctx.createRadialGradient(-1, -0.5, 0.5, 0, 0, 4);
  eyeGrad.addColorStop(0, '#ffffff');
  eyeGrad.addColorStop(0.35, '#ffdc52');
  eyeGrad.addColorStop(0.8, '#f07422');
  eyeGrad.addColorStop(1.0, '#781c0c');
  ctx.fillStyle = eyeGrad;
  ctx.beginPath();
  ctx.ellipse(0, 0, 4.2, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Slit pupil
  ctx.fillStyle = '#08010d';
  ctx.beginPath();
  ctx.ellipse(0.2, 0, 1.2, 2.5, 0.1, 0, Math.PI * 2);
  ctx.fill();

  // Specular gleam
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-1.2, -1.0, 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Sleek Whipping Whiskers (thin white/gold arcs sweeping backward in the wind)
  ctx.strokeStyle = 'rgba(255, 240, 200, 0.65)';
  ctx.lineWidth = 0.8;
  const whiskerBaseX = 14;
  const whiskerBaseY = 3;
  for (let wi = -2; wi <= 2; wi++) {
    ctx.beginPath();
    ctx.moveTo(whiskerBaseX, whiskerBaseY + wi * 1.5);
    const tipX = whiskerBaseX + 18 + wi * 3;
    const tipY = whiskerBaseY + wi * 6 + Math.sin(phi * 2 + wi) * 3;
    ctx.quadraticCurveTo(whiskerBaseX + 10, whiskerBaseY + wi * 2, tipX, tipY);
    ctx.stroke();
  }

  ctx.restore(); // restore head transform

  // ----------------------------------------------------
  // 9. DYNAMIC SPEED ATMOSPHERE (WIND EMBERS & SPEED STREAKS)
  // ----------------------------------------------------
  // Swirling glowing particles/embers whipping past horizontally
  const numParticles = 28;
  for (let i = 0; i < numParticles; i++) {
    const seed = i * 137.5;
    // Speed varied by layer
    const speed = 450 + (i % 5) * 85;
    const px = (w * 1.5 - ((t * speed + seed * 9) % (w * 1.5))) - 50;
    const py = (seed * 3.7) % (h * 0.88);
    const pSize = 1.2 + (i % 4) * 0.9;
    const streakLen = pSize * (8 + (i % 3) * 6);
    const alpha = 0.25 + (Math.sin(loopT * Math.PI * 2 + i) + 1) * 0.3;

    ctx.strokeStyle = (i % 2 === 0) ? `rgba(255, 205, 110, ${alpha})` : `rgba(240, 100, 60, ${alpha})`;
    ctx.lineWidth = pSize * 0.7;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + streakLen, py - (streakLen * 0.08));
    ctx.stroke();
  }

  // Roof dust / impact kick puffs when paws strike
  // Forefoot impact around phi ~ 0.2, Hindfoot impact around phi ~ 0.75
  const impactFore = Math.max(0, 1.0 - Math.abs(phi - 1.3) * 5.0);
  const impactHind = Math.max(0, 1.0 - Math.abs(phi - 4.7) * 5.0);
  const dustAlpha = Math.max(impactFore, impactHind);

  if (dustAlpha > 0.05) {
    ctx.fillStyle = `rgba(229, 139, 56, ${dustAlpha * 0.35})`;
    for (let d = 0; d < 4; d++) {
      const dX = (impactFore > impactHind ? foreNear[3].x : hindNear[3].x) - 12 - d * 8;
      const dY = roofY - 2 - d * 2.5;
      ctx.beginPath();
      ctx.arc(dX, dY, 3 + d * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ----------------------------------------------------
  // 10. FOREGROUND CINEMATIC VIGNETTE
  // ----------------------------------------------------
  const vigGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.35, w * 0.5, h * 0.5, w * 0.72);
  vigGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vigGrad.addColorStop(0.7, 'rgba(10, 4, 18, 0.2)');
  vigGrad.addColorStop(1.0, 'rgba(5, 1, 10, 0.75)');
  ctx.fillStyle = vigGrad;
  ctx.fillRect(0, 0, w, h);
}
