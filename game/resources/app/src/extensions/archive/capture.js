function freeze(source) {
  const frame = document.createElement('canvas');
  frame.width = source.width; frame.height = source.height;
  frame.getContext('2d').drawImage(source, 0, 0);
  return frame;
}

async function desktopFrame(surface, game, signal) {
  // Hide the table HUD and open gallery, but leave the game's own UI intact.
  document.documentElement.classList.add('archive-capturing');
  let bytes;
  try {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    signal.throwIfAborted();
    if (game !== surface.frame) throw new Error('Сцена сменилась. Повтори снимок.');
    bytes = await window.perspectiveDesktop.captureTable();
  } finally { document.documentElement.classList.remove('archive-capturing'); }
  return createImageBitmap(new Blob([bytes], { type: 'image/png' }));
}

export async function captureFrame(canvas, surface, signal) {
  signal.throwIfAborted();
  if (!surface?.active) return freeze(canvas);
  const game = surface.frame;
  if (!game) throw new Error('Подожди, пока загрузится игровая сцена.');
  const bitmap = globalThis.perspectiveDesktop?.captureTable
    ? await desktopFrame(surface, game, signal)
    : await surface.readFrame(signal);
  try {
    signal.throwIfAborted();
    if (game !== surface.frame) throw new Error('Сцена сменилась. Повтори снимок.');
    return freeze(bitmap);
  } finally { bitmap.close(); }
}

export function pixelPoint(canvas, event) {
  const box = canvas.getBoundingClientRect();
  const scale = (value, size, display) => Math.max(0, Math.min(size, value * size / display));
  return {
    x: scale(event.clientX - box.left, canvas.width, box.width),
    y: scale(event.clientY - box.top, canvas.height, box.height),
  };
}

export function selectionRect(start, end) {
  const x = Math.floor(Math.min(start.x, end.x)), y = Math.floor(Math.min(start.y, end.y));
  return { x, y, width: Math.ceil(Math.max(start.x, end.x)) - x, height: Math.ceil(Math.max(start.y, end.y)) - y };
}

function drag(canvas, { start, move, finish, cancel }) {
  let pointer = null;
  canvas.onpointerdown = event => {
    if (pointer !== null || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    start(pixelPoint(canvas, event));
  };
  canvas.onpointermove = event => {
    if (pointer === event.pointerId) move(pixelPoint(canvas, event));
  };
  canvas.onpointerup = event => {
    if (pointer !== event.pointerId) return;
    pointer = null;
    finish(pixelPoint(canvas, event));
  };
  canvas.onlostpointercapture = canvas.onpointercancel = event => {
    if (pointer !== event.pointerId) return;
    pointer = null; cancel();
  };
}

export function selectArea(frame, outline, hint, onSelect) {
  let anchor;
  function reset() { hint.hidden = false; outline.hidden = true; }
  drag(frame, {
    start(point) { anchor = point; hint.hidden = true; },
    move(point) {
      const { x, y, width, height } = selectionRect(anchor, point);
      Object.assign(outline.style, {
        left: x / frame.width * 100 + '%', top: y / frame.height * 100 + '%',
        width: width / frame.width * 100 + '%', height: height / frame.height * 100 + '%',
      });
      outline.dataset.size = width + ' × ' + height;
      outline.hidden = false;
    },
    finish(point) {
      const rect = selectionRect(anchor, point);
      reset();
      if (rect.width < 5 || rect.height < 5) return;
      onSelect(rect);
    },
    cancel: reset,
  });
  reset();
}

export function annotate(frame, rect, paper, pen, undo, redo) {
  const strokes = [], undone = [];
  let active;
  paper.width = rect.width; paper.height = rect.height;
  paper.style.setProperty('--ratio', rect.width / rect.height);
  paper.style.setProperty('--ideal', Math.max(360, rect.width) + 'px');
  const ctx = paper.getContext('2d');
  function paint(stroke, from, to) {
    ctx.strokeStyle = stroke.color; ctx.lineWidth = stroke.width;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
  }
  function redraw() {
    ctx.drawImage(frame, rect.x, rect.y, rect.width, rect.height, 0, 0, paper.width, paper.height);
    for (const stroke of strokes) {
      let previous = stroke.points[0];
      for (const point of stroke.points) {
        paint(stroke, previous, point); previous = point;
      }
    }
    undo.disabled = !strokes.length; redo.disabled = !undone.length;
  }
  function append(point) {
    paint(active, active.points.at(-1), point);
    active.points.push(point);
  }
  drag(paper, {
    start(point) {
      paper.focus();
      active = { color: pen.color, width: pen.width * paper.width / paper.getBoundingClientRect().width, points: [point] };
      paint(active, point, point);
    },
    move: append,
    finish(point) { append(point); strokes.push(active); active = null; undone.length = 0; undo.disabled = false; redo.disabled = true; },
    cancel() { active = null; redraw(); },
  });
  undo.onclick = () => { if (!active && strokes.length) { undone.push(strokes.pop()); redraw(); } };
  redo.onclick = () => { if (!active && undone.length) { strokes.push(undone.pop()); redraw(); } };
  redraw();
}
