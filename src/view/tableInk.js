import { babylon as B, color } from './engine.js';
import { cellCorners, measure, touchesStroke } from '../core/table.js';

// Render in each viewer's camera, keeping widths and hit targets in CSS pixels.
export function createInk(view, canvas) {
  const ctx = canvas.getContext?.('2d'), identity = B.Matrix.Identity();
  let width, height, matrix, viewport, painted = false, paths = [];
  function project(p) {
    const v = B.Vector3.Project(new B.Vector3(p.x, p.y, p.z), identity, matrix, viewport);
    return v.z > 0 && v.z < 1 && Number.isFinite(v.x + v.y) ? v : null;
  }

  function stroke(path, tint, weight, dashed = false) {
    ctx.strokeStyle = '#09111dcc'; ctx.lineWidth = weight + 2.5;
    if (dashed) ctx.setLineDash([8, 5]);
    ctx.stroke(path);
    ctx.strokeStyle = tint; ctx.lineWidth = weight; ctx.stroke(path);
    if (dashed) ctx.setLineDash([]);
  }

  function drawMark(mark, tint) {
    const cell = mark.kind === 'cell';
    const points = cell ? cellCorners(view.config, mark.points[0]) : mark.points;
    const path = new Path2D(), segments = [];
    let previous, first;
    function segment(a, b) {
      segments.push([a, b]);
      path.lineTo(b.x, b.y);
    }
    for (const point of points) {
      const p = project(point);
      if (!p && cell) return;
      if (p && previous) segment(previous, p);
      else if (p) { path.moveTo(p.x, p.y); first = p; }
      previous = p;
    }
    if (cell) {
      segments.push([previous, first]);
      path.closePath(); ctx.fillStyle = tint + '55'; ctx.fill(path);
    } else if (points.length === 1 && previous) segment(previous, { x: previous.x + .01, y: previous.y });
    else if (mark.kind === 'arrow' && previous) {
      const a = project(points[0]), b = previous;
      if (!a) return;
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const size = Math.min(20, Math.hypot(b.x - a.x, b.y - a.y) * .5);
      for (const side of [-.5, .5]) {
        path.moveTo(b.x, b.y);
        segment(b, { x: b.x - size * Math.cos(angle + side), y: b.y - size * Math.sin(angle + side) });
      }
    }
    stroke(path, tint, cell ? 2 : 3.5);
    if (mark.id) paths.push({ mark, path, cell, segments });
  }

  function drawSignal(signal, tint) {
    if (signal.kind === 'pointer') {
      const p = project(signal.end);
      if (!p) return;
      const cursor = new Path2D();
      cursor.moveTo(p.x, p.y); cursor.lineTo(p.x + 6, p.y + 22);
      cursor.lineTo(p.x + 11, p.y + 13); cursor.lineTo(p.x + 21, p.y + 10); cursor.closePath();
      ctx.fillStyle = tint; ctx.fill(cursor); stroke(cursor, tint, 1.5);
      return;
    }
    const cells = signal.kind === 'cells';
    const { start, end, distance } = measure(view.config, signal.start, signal.end, cells);
    const a = project(start), b = project(end);
    if (!a || !b) return;
    const line = new Path2D();
    line.moveTo(a.x, a.y); line.lineTo(b.x, b.y);
    stroke(line, tint, 2.5, true);
    for (const p of [a, b]) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = tint; ctx.fill(); ctx.strokeStyle = '#101d2c'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    const label = (cells ? distance : '≈ ' + distance.toFixed(1)) + ' кл.';
    ctx.font = '600 14px "Segoe UI", sans-serif';
    const w = ctx.measureText(label).width + 22;
    const x = Math.max(5, Math.min(width - w - 5, (a.x + b.x - w) / 2));
    const y = Math.max(5, Math.min(height - 35, (a.y + b.y) / 2 - 43));
    ctx.beginPath(); ctx.roundRect(x, y, w, 29, 8);
    ctx.fillStyle = '#0e1c2cf5'; ctx.fill(); ctx.strokeStyle = tint; ctx.stroke();
    ctx.fillStyle = tint; ctx.fillText(label, x + 11, y + 19);
  }

  function draw(marks, preview, signal, table, members, tint) {
    const empty = !marks.length && !preview && !signal && !table?.signals.size;
    if (empty && !painted) return;
    painted = !empty;
    matrix = view.scene.getTransformMatrix();
    width = canvas.clientWidth; height = canvas.clientHeight;
    viewport = view.scene.activeCamera.viewport.toGlobal(width, height);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height); ctx.lineCap = ctx.lineJoin = 'round';
    paths = [];
    for (const mark of marks) drawMark(mark, mark.color);
    if (preview) drawMark(preview, tint);
    for (const [id, remote] of table?.signals || []) {
      const member = members.find(m => m.id === id);
      if (member) drawSignal(remote, member.color);
    }
    if (signal) drawSignal(signal, tint);
    ctx.resetTransform();
  }

  function hit(x, y) {
    if (!paths.length) return null;
    ctx.lineWidth = 15;
    for (let i = paths.length - 1; i >= 0; i--) {
      const { path, cell, mark } = paths[i];
      if ((cell && ctx.isPointInPath(path, x, y)) || ctx.isPointInStroke(path, x, y)) return mark;
    }
    return null;
  }
  function sweep(a, b, ids, owner) {
    for (const { mark, segments, path, cell } of paths) {
      if (ids.has(mark.id) || (owner && mark.from !== owner)) continue;
      if ((cell && ctx.isPointInPath(path, b.x, b.y)) || segments.some(([p, q]) => touchesStroke(a, b, p, q))) {
        ids.add(mark.id);
      }
    }
  }
  return { draw, hit, sweep };
}

// A single stencil layer follows animated meshes, including alpha-cutout tokens.
export function createOutlines(view) {
  let layer;
  const highlighted = new Map();
  const cached = new Map();
  function update(selected) {
    // Avoid walking every child mesh of a loaded model on every frame.
    let changed = cached.size !== selected.size;
    for (const [id, tint] of selected) {
      const entry = view.entries.get(id), prior = cached.get(id);
      if (!prior || prior.tint !== tint || prior.entry !== entry || prior.ring !== entry?.ring || prior.local !== (view.selectedId === id)) changed = true;
    }
    if (!changed) return;
    cached.clear();
    const wanted = new Map();
    for (const [id, tint] of selected) {
      const entry = view.entries.get(id);
      cached.set(id, { entry, ring: entry?.ring, tint, local: view.selectedId === id });
      if (!entry || entry.isMapTile) continue;
      if (entry.ring) {
        entry.ring.isVisible = view.selectedId === id && !entry.isToken;
        if (entry.ring.isVisible && entry.ringTint !== tint) {
          entry.ring.material.emissiveColor.copyFrom(color(tint));
          entry.ringTint = tint;
        }
      }
      for (const mesh of entry.visual.getChildMeshes()) {
        if (mesh instanceof B.Mesh && mesh.getTotalVertices()) wanted.set(mesh, tint);
      }
    }
    for (const mesh of highlighted.keys()) if (wanted.get(mesh) !== highlighted.get(mesh)) {
      if (!mesh.isDisposed()) layer.removeMesh(mesh);
      highlighted.delete(mesh);
    }
    for (const [mesh, tint] of wanted) if (!highlighted.has(mesh)) {
      if (!layer) {
        layer = new B.HighlightLayer('table-selection', view.scene, {
          isStroke: true, mainTextureRatio: 1, blurTextureSizeRatio: 1, blurHorizontalSize: 1, blurVerticalSize: 1,
        });
        layer.innerGlow = false;
      }
      layer.addMesh(mesh, color(tint));
      highlighted.set(mesh, tint);
    }
  }
  return { update, dispose: () => layer?.dispose() };
}
