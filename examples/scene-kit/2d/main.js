import { canvas, lights, pins } from '../game.js';
const g = canvas.getContext('2d');
const stars = new Image();
stars.src = PVTT.asset('media/compass.svg');
const tau = Math.PI * 2;
const islands = [[-307, 7, 1], [4, -95, .82], [283, 39, 1.14]];
const random = n => Math.sin(n * 153.18) * .5 + .5;
function ellipse(x, y, w, h, color) {
  g.fillStyle = color; g.beginPath(); g.ellipse(x, y, w, h, 0, 0, tau); g.fill();
}
function shore(radius, color, index, line = false) {
  g.beginPath();
  for (let j = 0; j <= 100; j++) {
    const a = j * tau / 100;
    const r = radius * (1 + .13 * Math.cos(3 * a + index) + .09 * Math.sin(6 * a - index) + .04 * Math.cos(11 * a));
    g.lineTo(r * Math.cos(a), r * .66 * Math.sin(a));
  }
  g.closePath();
  if (line) { g.strokeStyle = color; g.stroke(); } else { g.fillStyle = color; g.fill(); }
}
function island(i, t, scale) {
  const [x, y, s] = islands[i];
  g.save(); g.translate(x, y); g.scale(s, s);
  for (let j = 0; j < 3; j++) shore(124 + j * 13 + 3 * Math.cos(t + j), '#81eee449', i, true);
  shore(121, '#209eaa77', i); shore(109, '#79cec8', i); shore(105, '#eab476', i);
  g.translate(0, -6);
  shore(103, '#ffe2a6', i); shore(93, '#69b297', i); shore(82, '#408c7a', i);
  for (let j = 0; j < 23; j++) {
    const a = j * 2.4, r = 36 + random(3 * j + i) * 39;
    const px = Math.cos(a) * r, py = Math.sin(a) * r * .6;
    if (Math.abs(px) < 28) continue;
    ellipse(px, py, 8, 4, '#12646a');
    for (let k = 0; k < 2; k++) {
      g.fillStyle = k ? '#195962' : '#103952';
      g.beginPath(); g.moveTo(px - 9, py - k * 7); g.lineTo(px, py - 22 - k * 6);
      g.lineTo(px + 9, py - k * 7); g.fill();
    }
  }
  ellipse(0, 9, 29, 12, '#12405788');
  g.beginPath(); g.moveTo(-20, 7); g.lineTo(-12, -55); g.lineTo(12, -55); g.lineTo(20, 7);
  g.fillStyle = '#fff4db'; g.fill();
  g.fillStyle = '#ec6f51'; g.fillRect(-16, -35, 32, 16);
  g.fillStyle = '#183848'; g.fillRect(-5, -8, 10, 15); g.fillRect(-20, -58, 40, 6);
  g.fillRect(-14, -81, 28, 23);
  g.fillStyle = lights[i] ? '#ffeb92' : '#90cdd5'; g.fillRect(-10, -78, 20, 17);
  g.beginPath(); g.moveTo(-19, -81); g.lineTo(0, -100); g.lineTo(19, -81); g.fillStyle = '#ff8060'; g.fill();
  if (lights[i]) {
    g.translate(0, -69); g.rotate(t * .45 + i * 2);
    const beam = g.createLinearGradient(0, 0, 200, 0);
    beam.addColorStop(0, '#fff0b7ad'); beam.addColorStop(1, '#fff4a000');
    g.fillStyle = beam; g.beginPath(); g.moveTo(0, 0); g.lineTo(200, 36); g.lineTo(200, -36); g.fill();
  }
  g.restore();
  pins[i].style.left = innerWidth / 2 + x * scale + 'px';
  pins[i].style.top = innerHeight * .48 + (y - 75 * s) * scale + 'px';
}
function resize() {
  const d = Math.min(2, devicePixelRatio);
  canvas.width = innerWidth * d; canvas.height = innerHeight * d; g.scale(d, d);
}
addEventListener('resize', resize); resize();
function draw(ms) {
  const t = ms / 1000, scale = Math.min(innerWidth / 1030, innerHeight / 615);
  const bg = g.createLinearGradient(0, 0, 0, innerHeight);
  bg.addColorStop(0, '#092642'); bg.addColorStop(.63, '#12627a'); bg.addColorStop(1, '#0b344b');
  g.fillStyle = bg; g.fillRect(0, 0, innerWidth, innerHeight);
  g.save(); g.translate(innerWidth / 2, innerHeight * .48); g.scale(scale, scale);
  for (let j = 1; j <= 520; j++) {
    const x = (random(j + 17) - .5) * 1800, y = (random(j * .31) - .5) * 900;
    ellipse(x + 6 * Math.sin(t + j), y, 4 + 8 * random(j), .9, '#acf8ff27');
  }
  if (stars.complete && stars.naturalWidth) g.drawImage(stars, 351, -238, 92, 92);
  g.setLineDash([6, 8]); g.lineDashOffset = -t * 6; g.strokeStyle = '#ffe0a2aa'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-620, 135); g.bezierCurveTo(-260, 182, -65, 92, 0, 11); g.bezierCurveTo(100, -90, 177, 225, 567, 124); g.stroke();
  g.setLineDash([]); g.lineWidth = 1;
  islands.forEach((_, i) => island(i, t, scale));
  g.translate(-145, 110 + 3 * Math.sin(1.7 * t)); g.rotate(.05 * Math.sin(t));
  ellipse(0, 9, 34, 5, '#0a384f');
  g.fillStyle = '#663c36'; g.fillRect(-25, -5, 50, 11); g.fillRect(-1, -52, 2, 50);
  for (const k of [1, -1]) {
    g.fillStyle = k === 1 ? '#fff1c6' : '#ec8060';
    g.beginPath(); g.moveTo(3 * k, -50); g.lineTo(22 * k, -9); g.lineTo(3 * k, -9); g.fill();
  }
  g.restore(); requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
