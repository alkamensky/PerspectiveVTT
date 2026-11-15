/* Example extension, MIT — see LICENSE. Works as static files on Cloudflare Pages. */
(async () => {
  const status = document.getElementById('status');
  const attempt = fn => async () => { try { await fn(); status.textContent = ''; } catch (e) { status.textContent = e.message; } };
  try {
    await HT.ready;
    // Selection is already highlighted by the tabletop, including its base height.
    // Do not add a second, ground-level selection ring from this example.
    await HT.overlays.clear();
    const session = await HT.session.get();
    document.getElementById('role').textContent = session.role === 'gm' ? 'ГМ · все миниатюры' : 'Игрок · все видимые миниатюры';
    let rendering = false, again = false;
    async function render() {
      if (rendering) { again = true; return; }
      rendering = true;
      try {
        const [allFigures, selected] = await Promise.all([HT.scene.getFigures(), HT.selection.get()]);
        const figures = allFigures.filter(figure => figure.kind !== 'map-tile');
        const dataById = new Map();
        for (let i = 0; i < figures.length; i += 200) for (const row of await HT.storage.getMany(figures.slice(i, i + 200).map(f => f.id))) dataById.set(row.id, row.value || {});
        const rows = figures.map(figure => ({ figure, data: dataById.get(figure.id) }));
        rows.sort((a, b) => (b.data.initiative || 0) - (a.data.initiative || 0));
        const nodes = rows.map(({ figure, data }) => {
          const row = document.createElement('article'); row.className = selected.includes(figure.id) ? 'selected' : '';
          const name = document.createElement('strong'); name.textContent = figure.name; row.append(name);
          const fields = document.createElement('div'); fields.className = 'fields';
          const editable = session.role === 'gm' || figure.visible !== false;
          for (const [key, title, fallback] of [['initiative', 'Инициатива', 0], ['hp', 'Здоровье', 10]]) {
            const label = document.createElement('label'); label.textContent = title;
            const input = document.createElement('input'); input.type = 'number'; input.value = data[key] ?? fallback; input.disabled = !editable;
            input.onchange = attempt(async () => { const value = Number(input.value); if (!Number.isFinite(value)) return; const latest = await HT.storage.get('figure', figure.id) || {}; await HT.storage.set('figure', { ...latest, [key]: value }, figure.id); });
            label.append(input); fields.append(label);
          }
          row.append(fields);
          const buttons = document.createElement('div'); buttons.className = 'buttons';
          for (const [title, action] of [['Выбрать', () => HT.selection.set(figure.id)], ['Следить', () => HT.camera.follow(figure.id)], ['d20', async () => { const latest = await HT.storage.get('figure', figure.id) || {}; await HT.storage.set('figure', { ...latest, initiative: 1 + Math.floor(Math.random() * 20) }, figure.id); }]]) {
            const b = document.createElement('button'); b.textContent = title; b.disabled = title === 'd20' && !editable; b.onclick = attempt(action); buttons.append(b);
          }
          row.append(buttons); return row;
        });
        document.getElementById('figures').replaceChildren(...nodes);
      } finally { rendering = false; if (again) { again = false; await render(); } }
    }
    for (const name of ['scene.change', 'figures.change', 'selection.change', 'storage.change']) await HT.on(name, attempt(render));
    await HT.on('ui.action', attempt(async () => {
      const ids = await HT.selection.get(); const figures = await HT.scene.getFigures();
      const figure = figures.find(f => f.id === ids[0]);
      if (figure) await HT.scene.updateFigures([{ id: figure.id, rotation: figure.rotation + 15 }]);
    }));
    await HT.ui.setActions([{ id: 'turn', title: 'Повернуть +15°', target: 'selection' }]);
    await render();
  } catch (error) { status.textContent = error.message; }
})();
