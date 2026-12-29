const FISH_SCALE = 1.0;
const FISH_CX = 320;
const FISH_CY = 200;
const LOOP = 3.0;

function phase(t, period) {
  const p = ((t % period) + period) % period;
  return p / period;
}

function drawFish(ctx, t) {
  const c = phase(t, LOOP);            // 0..1 swim cycle
  const a = c * Math.PI * 2;           // body angle
  const bob = Math.sin(a) * 5;         // gentle rise/fall
  const tailWag = Math.sin(a * 2) * 0.5;      // tail, 2x cycle
  const pecFlap = Math.sin(a + Math.PI * 0.6) * 0.55; // pectoral fin
  const eyeSquash = 1 - Math.cos(a * 2) * 0.5;        // blink
  const bodySway = Math.sin(a) * 3;           // body follows weight

  ctx.save();
  ctx.translate(FISH_CX, FISH_CY + bob);
  ctx.scale(FISH_SCALE, FISH_SCALE);

  // ---------- Body ----------
  // Light from upper-left: top edge lighter, belly darker.
  const bodyGrad = ctx.createLinearGradient(-130, -70, 110, 70);
  bodyGrad.addColorStop(0, '#4fc3f7');   // sunlit back
  bodyGrad.addColorStop(1, '#01579b');   // shaded belly

  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(-130, 0);                   // snout
  // dorsal outline
  ctx.bezierCurveTo(-75, -28, -25, -58, 25, -58);
  ctx.bezierCurveTo(60, -58, 100, -40, 105, -20);
  // tail stock upper edge
  ctx.bezierCurveTo(115, -10, 120, 0, 120, 0);
  // tail fin upper lobe (drawn attached to body)
  ctx.bezierCurveTo(150, -45, 215, -85, 200, 0);
  ctx.bezierCurveTo(215, 85, 150, 45, 120, 0);
  // tail stock lower edge
  ctx.bezierCurveTo(115, 10, 100, 40, 105, 20);
  // ventral outline
  ctx.bezierCurveTo(60, 58, 25, 58, -25, 30);
  ctx.bezierCurveTo(-75, 18, -130, 0, -130, 0);
  ctx.closePath();
  ctx.fill();

  // ---------- Belly shadow (light direction baked in) ----------
  ctx.fillStyle = 'rgba(0, 40, 80, 0.25)';
  ctx.beginPath();
  ctx.moveTo(-130, 0);
  ctx.bezierCurveTo(-70, 18, -20, 48, 25, 52);
  ctx.bezierCurveTo(55, 52, 90, 42, 105, 20);
  ctx.bezierCurveTo(100, 20, -130, 0, -130, 0);
  ctx.closePath();
  ctx.fill();

  // ---------- Dorsal fin ----------
  const dorsalBaseX = -15;
  const dorsalBaseY = -58;
  const dorsalTipX = 20;
  const dorsalTipY = -95 + Math.sin(a) * 4; // follows body weight

  ctx.fillStyle = '#0288d1'; // slightly darker than back highlight
  ctx.beginPath();
  ctx.moveTo(dorsalBaseX, dorsalBaseY);
  ctx.bezierCurveTo(dorsalBaseX - 8, dorsalBaseY - 14,
                    dorsalTipX - 12, dorsalTipY - 22,
                    dorsalTipX, dorsalTipY);
  ctx.bezierCurveTo(dorsalTipX + 12, dorsalTipY - 18,
                    dorsalBaseX + 45, dorsalBaseY - 10,
                    dorsalBaseX + 45, dorsalBaseY);
  ctx.closePath();
  ctx.fill();

  // Dorsal fin highlight (light from above-left)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.beginPath();
  ctx.moveTo(dorsalBaseX - 2, dorsalBaseY - 4);
  ctx.bezierCurveTo(dorsalTipX - 6, dorsalTipY - 12,
                    dorsalTipX + 2, dorsalTipY - 8,
                    dorsalBaseX + 40, dorsalBaseY - 6);
  ctx.closePath();
  ctx.fill();

  // ---------- Pectoral fin (near side, lighter tone) ----------
  ctx.save();
  ctx.translate(-68, 0);
  ctx.rotate(pecFlap);
  ctx.fillStyle = '#81d4fa'; // lighter, near-side fin
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.bezierCurveTo(-45, -40, -80, -12, -55, 22);
  ctx.bezierCurveTo(-35, 32, 2, 16, 0, -10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // ---------- Pelvic fin (far side, darker tone) ----------
  ctx.save();
  ctx.translate(25, 55);
  ctx.rotate(Math.sin(a + 1) * 0.25);
  ctx.fillStyle = '#01579b'; // darker, far-side fin
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.bezierCurveTo(-20, -18, -35, -6, -22, 12);
  ctx.bezierCurveTo(-12, 16, 3, 10, 0, -6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // ---------- Tail fin ----------
  // Tail stock joint computed from body end (120, 0)
  const tailX = 120;
  const tailY = 0;
  ctx.save();
  ctx.translate(tailX, tailY);
  ctx.rotate(tailWag);

  ctx.fillStyle = '#0288d1';
  ctx.beginPath();
  ctx.moveTo(-6, -16);          // overlaps body so no gap
  ctx.bezierCurveTo(30, -55, 100, -90, 90, 0);
  ctx.bezierCurveTo(100, 90, 30, 55, -6, 16);
  ctx.bezierCurveTo(-14, 16, -12, -16, -6, -16);
  ctx.closePath();
  ctx.fill();

  // Tail fin split line / highlight
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-6, -16);
  ctx.lineTo(70, -10);
  ctx.stroke();
  ctx.restore();

  // ---------- Eye ----------
  ctx.save();
  ctx.translate(-100, -16);
  ctx.scale(1, eyeSquash);      // blink
  ctx.fillStyle = '#ffffff';
  fillEllipse(ctx, 0, 0, 10, 10, 0); // eyeball
  ctx.fillStyle = '#212121';
  fillEllipse(ctx, 2, -1, 4, 4, 0);  // pupil
  ctx.restore();

  // ---------- Mouth ----------
  ctx.strokeStyle = '#01579b';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-128, 2);
  ctx.bezierCurveTo(-136, 4, -140, 0, -136, -4);
  ctx.stroke();

  // ---------- Body highlight (light source) ----------
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.beginPath();
  ctx.moveTo(-90, -40);
  ctx.bezierCurveTo(-40, -62, 10, -60, 40, -42);
  ctx.bezierCurveTo(55, -30, 45, -10, 20, -20);
  ctx.bezierCurveTo(-5, -30, -70, -28, -90, -40);
  ctx.closePath();
  ctx.fill();

  ctx.restore(); // end fish transform
}

function draw(ctx, t, w, h) {
  // ---------- Background: water ----------
  const waterGrad = ctx.createLinearGradient(0, 0, 0, h);
  waterGrad.addColorStop(0, '#e0f7fa'); // surface light
  waterGrad.addColorStop(1, '#0277bd'); // depth dark
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, 0, w, h);

  // soft horizontal bands for depth, low contrast
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  for (let i = 0; i < 4; i++) {
    const y = (h / 5) * (i + 1) + Math.sin(t + i) * 8;
    ctx.beginPath();
    ctx.ellipse(w / 2, y, w * 0.6, 14, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---------- Soft contact shadow under fish ----------
  // Fish is neutrally buoyant; shadow grounds it in the water column.
  ctx.save();
  ctx.translate(FISH_CX, FISH_CY + 75);
  ctx.scale(FISH_SCALE, FISH_SCALE);
  ctx.fillStyle = 'rgba(0, 60, 110, 0.18)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 100, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // ---------- Fish ----------
  drawFish(ctx, t);
}
