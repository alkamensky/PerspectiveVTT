import { $ } from './dom.js';

export function createCameraUI({ state, notify, refreshCameraBlock, selectedRecord, setPopover }) {

  function showCameraPanel(open) {
    $('camera-panel').hidden = !open;
    $('open-camera-menu').classList.toggle('active', open);
    $('open-camera-menu').setAttribute('aria-expanded', String(open));
    if (open) { $('object-popover').hidden = true; renderCameraControls(); }
    refreshCameraBlock();
  }

  function renderCameraControls() {
    if (!state.view) return;
    const info = state.view.cameraInfo();
    if (info.perspective === '2d') {
      $('camera-mode-hud').hidden = true;
      $('camera-explainer').textContent = 'ЛКМ перемещает токен. ЛКМ по пустому месту, ПКМ или зажатое колёсико сдвигают карту. Колесо приближает к курсору. WASD и стрелки перемещают обзор.';
      $('camera-pointer-lock').disabled = true;
      return;
    }
    const select = $('camera-target');
    const previous = select.value || info.followId || state.view.selectedId;
    select.replaceChildren();
    for (const f of state.active?.figures || []) select.add(new Option(f.name, f.id));
    if ([...select.options].some(o => o.value === previous)) select.value = previous;
    $('camera-follow-action').disabled = !select.value;
    document.querySelectorAll('[data-camera-mode]').forEach(button => {
      button.classList.toggle('active', button.dataset.cameraMode === info.mode);
      button.setAttribute('aria-pressed', String(button.dataset.cameraMode === info.mode));
    });
    document.querySelectorAll('[data-observer-flight]').forEach(button => {
      const active = button.dataset.observerFlight === info.observerFlightMode;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    $('observer-flight-description').textContent = info.observerFlightMode === 'look'
      ? 'W/S летят по направлению взгляда, включая подъём или снижение. A/D — в стороны, Q/E — вертикально.'
      : 'W/S и A/D двигают камеру параллельно полю. Q/E меняют высоту независимо от взгляда.';
    const hud = $('camera-mode-hud');
    hud.hidden = info.mode !== 'follow';
    $('camera-mode-name').textContent = info.mode === 'follow' ? `ЗА СПИНОЙ · ${info.followName || 'Фигурка'}` : 'ОБЗОР';
    $('camera-mode-shortcuts').textContent = info.mode === 'follow'
      ? 'WASD — движение · Q/E — разворот · ПКМ — поворот камерой · колесо — дистанция'
      : 'WASD — движение · ЛКМ — сдвиг · ПКМ — взгляд · СКМ — орбита · колесо — приближение';
    $('camera-explainer').textContent = info.mode === 'free'
      ? 'Единый обзор: WASD и колесо перемещают камеру, ЛКМ по пустому месту сдвигает кадр, ПКМ поворачивает взгляд. Зажми колёсико и двигай мышь для вращения камеры вокруг точки на поле. ЛКМ по фигурке перемещает её. Q/E — высота, Shift — быстрее.'
      : 'Камера следует за миниатюрой. WASD перемещает фигурку, поворот мышью поворачивает её вокруг вертикальной оси. Магнит применяется при остановке.';
    $('camera-pointer-lock').disabled = false;
    $('camera-pointer-lock').textContent = info.pointerLocked ? 'Esc — отпустить курсор' : '⌖ Захватить курсор (Esc — выход)';
  }

  function returnToTable() {
    state.view.returnToTable();
    showCameraPanel(false);
    renderCameraControls();
    notify('Обзор: камера откреплена от миниатюры.');
  }

  function resetCamera() {
    state.view.fitCamera();
    showCameraPanel(false);
    renderCameraControls();
  }

  function changeCameraMode(mode) {
    const target = $('camera-target').value || state.view.selectedId || state.active?.figures[0]?.id;
    if (!state.view.setCameraMode(mode, target)) { notify('Выбери фигурку на поле или в списке камеры.', true); return; }
    showCameraPanel(false);
    renderCameraControls();
    notify(mode === 'free'
      ? 'Обзор: WASD и колесо — движение, ЛКМ — сдвиг кадра, ПКМ — взгляд.'
      : 'Камера закреплена за фигуркой: WASD — движение, ПКМ — поворот.');
  }

  function followSelected() {
    const fig = selectedRecord();
    if (!fig) { notify('Сначала выбери фигурку.', true); return; }
    if (!state.view.setCameraMode('follow', fig.id)) return;
    setPopover(false);
    showCameraPanel(false);
    renderCameraControls();
    notify('Камера за фигуркой: WASD — движение, удерживай ПКМ для поворота.');
  }
  return { showCameraPanel, renderCameraControls, returnToTable, resetCamera, changeCameraMode, followSelected };
}
