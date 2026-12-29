// cycle: 0.75
// Loop 3s, movement cycle 0.75s (4 repeats per loop)

function draw(ctx, t, w, h) {
  // Clear and paint background
  drawBackground(ctx, w, h, t);

  // Cat position & cycle calculation
  // Cat moves across screen from left to right, wrapping seamlessly
  const cycleTime = 0.75;
  const progress = (t % cycleTime) / cycleTime; // 0..1 phase within one stride
  
  // Overall motion across x-axis (loops 4 times in 3 seconds = continuous run)
  const totalTravel = w + 200;
  const startX = -100;
  const currentX = startX + ((t / 3) * totalTravel) % totalTravel;

  // Vertical bounding bounce (gallop has 2 flight phases / bounds)
  // Curve bounce: high during extension and flexion flight
  const bounce = Math.sin(progress * Math.PI * 4) * 12;
  const catY = h * 0.62 + bounce;

  // Scale of cat relative to 640x360 canvas
  const scale = 0.75;

  ctx.save();
  ctx.translate(currentX, catY);
  ctx.scale(scale, scale);

  // Cast shadow on the ground
  drawShadow(ctx, bounce);

  // Draw Cat Parts (Back-to-Front layering)
  // Far legs -> Tail -> Spine/Body -> Head -> Near legs
  drawLeg(ctx, progress, true, true);   // Far Hind Leg
  drawLeg(ctx, progress, true, false);  // Far Front Leg
  drawTail(ctx, progress);
  drawBody(ctx, progress);
  drawHead(ctx, progress);
  drawLeg(ctx, progress, false, true);  // Near Hind Leg
  drawLeg(ctx, progress, false, false); // Near Front Leg

  ctx.restore();
}

function drawBackground(ctx, w, h, t) {
  // Rich stylized night/twilight backdrop with speed lines
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#0d1b2a');
  grad.addColorStop(0.6, '#1b263b');
  grad.addColorStop(1, '#415a77');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Ground plane
  const groundGrad = ctx.createLinearGradient(0, h * 0.65, 0, h);
  groundGrad.addColorStop(0, '#101726');
  groundGrad.addColorStop(1, '#080d1a');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, h * 0.65, w, h - h * 0.65);

  // Ground edge glowing line
  ctx.strokeStyle = '#2e436e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.65);
  ctx.lineTo(w, h * 0.65);
  ctx.stroke();

  // Speed lines in background for dynamism
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1.5;
  const speed = (t * 800) % 200;
  for (let i = 0; i < 6; i++) {
    const y = 40 + i * 45;
    const offset = (speed + i * 70) % (w + 200);
    ctx.beginPath();
    ctx.moveTo(w - offset, y);
    ctx.lineTo(w - offset - 120, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawShadow(ctx, bounce) {
  ctx.save();
  // Shadow shrinks and softens when cat is high in air
  const shadowScale = Math.max(0.4, 1 - Math.abs(bounce) / 25);
  const shadowAlpha = Math.max(0.15, 0.4 - Math.abs(bounce) / 40);
  
  ctx.translate(0, 65 - bounce); // Lock shadow near ground y
  ctx.scale(shadowScale, shadowScale * 0.3);
  
  const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, 90);
  grad.addColorStop(0, `rgba(0, 5, 15, ${shadowAlpha})`);
  grad.addColorStop(1, 'rgba(0, 5, 15, 0)');
  
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 90, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBody(ctx, progress) {
  // Spine stretches in extended flight, bunches up in flexed flight
  const flex = Math.sin(progress * Math.PI * 2); 
  const stretch = flex * 15;

  ctx.save();
  
  // Sleek black cat body color with dark charcoal highlight
  const bodyGrad = ctx.createLinearGradient(-40, -30, 40, 20);
  bodyGrad.addColorStop(0, '#212529');
  bodyGrad.addColorStop(0.5, '#111315');
  bodyGrad.addColorStop(1, '#050505');
  ctx.fillStyle = bodyGrad;

  // Construct smooth bezier body silhouette
  ctx.beginPath();
  // Chest / Shoulder front
  ctx.moveTo(35 + stretch * 0.5, -15);
  // Back spine curve
  ctx.bezierCurveTo(10, -35 - flex * 5, -20, -30 + flex * 5, -45 - stretch * 0.5, -10);
  // Rump / Hip back
  ctx.bezierCurveTo(-55 - stretch * 0.5, 5, -45, 20, -35, 15);
  // Belly curve (tightens when flexing)
  ctx.bezierCurveTo(-10, 25 - flex * 10, 15, 20 - flex * 5, 30, 5);
  ctx.closePath();
  ctx.fill();

  // Subtle sleek rim highlight along top of back
  ctx.strokeStyle = 'rgba(200, 220, 255, 0.15)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(30 + stretch * 0.5, -15);
  ctx.bezierCurveTo(10, -33 - flex * 5, -20, -28 + flex * 5, -40 - stretch * 0.5, -10);
  ctx.stroke();

  ctx.restore();
}

function drawHead(ctx, progress) {
  // Head stays relatively stable, slight up/down Bob
  const headBob = Math.cos(progress * Math.PI * 2) * 3;

  ctx.save();
  ctx.translate(45, -22 + headBob);

  // Main Head Mass
  const headGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
  headGrad.addColorStop(0, '#2c3036');
  headGrad.addColorStop(1, '#0a0b0d');
  ctx.fillStyle = headGrad;

  ctx.beginPath();
  ctx.ellipse(0, 0, 18, 14, -0.1, 0, Math.PI * 2);
  ctx.fill();

  // Ears
  // Near Ear
  ctx.fillStyle = '#181a1d';
  ctx.beginPath();
  ctx.moveTo(-4, -10);
  ctx.lineTo(2, -26);
  ctx.lineTo(10, -8);
  ctx.closePath();
  ctx.fill();
  // Inner Ear Pink Accent
  ctx.fillStyle = '#e63946';
  ctx.beginPath();
  ctx.moveTo(-1, -11);
  ctx.lineTo(3, -22);
  ctx.lineTo(8, -9);
  ctx.closePath();
  ctx.fill();

  // Far Ear (slightly behind, darker)
  ctx.fillStyle = '#0d0e10';
  ctx.beginPath();
  ctx.moveTo(-12, -8);
  ctx.lineTo(-10, -23);
  ctx.lineTo(-2, -8);
  ctx.closePath();
  ctx.fill();

  // Glowing Glowing Green Eye (focused forward)
  ctx.fillStyle = '#52b788';
  ctx.beginPath();
  ctx.ellipse(8, -2, 4.5, 6, 0.1, 0, Math.PI * 2);
  ctx.fill();

  // Slit Pupil
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(8.5, -2, 1.2, 5, 0.05, 0, Math.PI * 2);
  ctx.fill();

  // Eye Highlight
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(7, -4, 1.2, 0, Math.PI * 2);
  ctx.fill();

  // Snout & Whiskers
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.lineWidth = 1;
  // Top Whisker
  ctx.beginPath();
  ctx.moveTo(14, 2);
  ctx.lineTo(28, -2);
  ctx.stroke();
  // Bottom Whisker
  ctx.beginPath();
  ctx.moveTo(14, 4);
  ctx.lineTo(26, 6);
  ctx.stroke();

  ctx.restore();
}

function drawLeg(ctx, progress, isFar, isHind) {
  // Compute joint angles using offset phases for galloping rhythm
  // Phase offset between front and hind, and between left (near) and right (far)
  const phaseOffset = (isHind ? 0 : 0.35) + (isFar ? 0.08 : 0);
  const legCycle = (progress + phaseOffset) % 1;

  // Angles for Hip/Shoulder, Knee/Elbow, and Ankle/Wrist
  const legAngle = Math.sin(legCycle * Math.PI * 2);
  const flexAngle = Math.cos(legCycle * Math.PI * 2);

  ctx.save();

  // Base attachment points relative to body center
  let hipX = isHind ? -35 : 30;
  let hipY = isHind ? -5 : -5;

  // Colors: Far legs are darker to create depth
  const color = isFar ? '#090a0c' : '#1e2124';
  const strokeColor = isFar ? '#000000' : '#2c3036';

  ctx.fillStyle = color;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1;

  if (isHind) {
    // HIND LEG (Thigh -> Shin -> Paw)
    const thighLen = 32;
    const shinLen = 30;
    const footLen = 14;

    const a1 = legAngle * 0.9 + 0.2;            // Hip rotation
    const a2 = a1 - Math.max(0, flexAngle) * 1.2 - 0.4; // Knee bend
    const a3 = a2 + 0.8 + flexAngle * 0.5;      // Hock/Ankle angle

    const kneeX = hipX + Math.sin(a1) * thighLen;
    const kneeY = hipY + Math.cos(a1) * thighLen;

    const hockX = kneeX - Math.sin(a2) * shinLen;
    const hockY = kneeY + Math.cos(a2) * shinLen;

    const footX = hockX + Math.sin(a3) * footLen;
    const footY = hockY + Math.cos(a3) * footLen;

    // Smooth organic limb construction
    roundedLimb(ctx, hipX, hipY, kneeX, kneeY, 14);
    roundedLimb(ctx, kneeX, kneeY, hockX, hockY, 9);
    roundedLimb(ctx, hockX, hockY, footX, footY, 6);
  } else {
    // FRONT LEG (Shoulder -> Forearm -> Paw)
    const armLen = 28;
    const forearmLen = 26;
    const pawLen = 10;

    const a1 = -legAngle * 0.85 + 0.1;           // Shoulder angle
    const a2 = a1 + Math.max(0, -flexAngle) * 1.1; // Elbow bend
    const a3 = a2 - 0.3;                         // Wrist angle

    const elbowX = hipX + Math.sin(a1) * armLen;
    const elbowY = hipY + Math.cos(a1) * armLen;

    const wristX = elbowX + Math.sin(a2) * forearmLen;
    const wristY = elbowY + Math.cos(a2) * forearmLen;

    const pawX = wristX + Math.sin(a3) * pawLen;
    const pawY = wristY + Math.cos(a3) * pawLen;

    roundedLimb(ctx, hipX, hipY, elbowX, elbowY, 12);
    roundedLimb(ctx, elbowX, elbowY, wristX, wristY, 8);
    roundedLimb(ctx, wristX, wristY, pawX, pawY, 6);
  }

  ctx.restore();
}

function drawTail(ctx, progress) {
  // Tail whips dynamically behind the cat in a sine wave flow
  ctx.save();
  ctx.translate(-45, -12); // Attach to rump

  const pts = [];
  const segments = 8;
  const totalLength = 65;

  for (let i = 0; i <= segments; i++) {
    const frac = i / segments;
    // Wave motion travels down the tail
    const wave = Math.sin((progress * Math.PI * 2) - frac * 3) * (15 * frac);
    const x = -frac * totalLength;
    const y = -Math.pow(frac, 1.3) * 20 + wave;
    pts.push({ x, y });
  }

  // Draw tapered thick continuous path for tail
  ctx.fillStyle = '#141619';
  ctx.beginPath();
  
  // Left side of tail (top edge)
  for (let i = 0; i <= segments; i++) {
    const pt = pts[i];
    const width = (1 - (i / segments) * 0.75) * 6; // Taper from 6px to 1.5px
    if (i === 0) ctx.moveTo(pt.x, pt.y - width);
    else ctx.lineTo(pt.x, pt.y - width);
  }
  // Right side of tail (bottom edge returning)
  for (let i = segments; i >= 0; i--) {
    const pt = pts[i];
    const width = (1 - (i / segments) * 0.75) * 6;
    ctx.lineTo(pt.x, pt.y + width);
  }
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}
