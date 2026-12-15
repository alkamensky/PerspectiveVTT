import { $ } from './dom.js';
import { isAvatar } from '../core/project.js';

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
    const game = info.perspective === 'game', flying = info.mode === 'cinematic';
    $('app').dataset.gameCamera = game && info.mode !== 'free' ? 'active' : '';
    $('game-controls').hidden = !game || info.mode !== 'free';
    $('selected-follow').textContent = game ? 'От первого лица' : 'За фигуркой';
    $('selected-follow').title = game ? 'Управлять аватаром' : 'Перейти к камере за спиной фигурки';
    $('follow-mode-title').textContent = game ? 'От первого лица' : 'За фигуркой';
    $('camera-follow-action').textContent = game ? 'Управлять аватаром' : 'Закрепиться за фигуркой';
    $('object-follow').textContent = game ? 'От первого лица' : '◉ Закрепить камеру за фигуркой';
    if (info.perspective === '2d') {
      $('camera-mode-hud').hidden = true;
      $('camera-explainer').textContent = 'ЛКМ перемещает токен. ЛКМ по пустому месту, ПКМ или зажатое колёсико сдвигают карту. Колесо приближает к курсору. WASD и стрелки перемещают обзор.';
      $('camera-pointer-lock').disabled = true;
      return;
    }
    const select = $('camera-target');
    const previous = info.followId || select.value || state.view.selectedId;
    const targets = (state.active?.figures || []).filter(f => !game || (isAvatar(f) && !state.occupiedAvatars?.has(f.id)));
    if (game) {
      const avatars = $('game-avatar'), selected = avatars.value || previous;
      avatars.replaceChildren();
      for (const f of targets) avatars.add(new Option(f.name, f.id));
      if (targets.some(f => f.id === selected)) avatars.value = selected;
      if (!targets.length) avatars.add(new Option('Нет свободных аватаров', ''));
      avatars.disabled = $('game-enter').disabled = !targets.length;
    }
    select.replaceChildren();
    for (const f of targets) select.add(new Option(f.name, f.id));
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
    if (game) {
      hud.hidden = info.mode === 'free';
      $('camera-mode-name').textContent = flying ? 'ОБЛЁТ СЦЕНЫ' : `ОТ ПЕРВОГО ЛИЦА · ${info.followName || ''}`;
      $('camera-mode-shortcuts').textContent = flying ? 'Автоматическое движение камеры' : 'WASD — шаг · ПКМ — взгляд · Shift — бег';
      $('camera-explainer').textContent = 'Выбери свободного 3D-персонажа. WASD — движение, ПКМ — взгляд, Q/E — поворот. Esc возвращает к обзору.';
    }
    $('camera-pointer-lock').disabled = flying;
    $('camera-pointer-lock').textContent = info.pointerLocked ? 'Esc — отпустить курсор' : '⌖ Захватить курсор (Esc — выход)';
  }

  function returnToTable() {
    state.view.returnToTable();
    showCameraPanel(false);
    renderCameraControls();
    if (!state.view.isGame) notify('Свободный обзор');
  }

  function resetCamera() {
    state.view.fitCamera();
    showCameraPanel(false);
    renderCameraControls();
  }

  function changeCameraMode(mode, target = $('camera-target').value || state.view.selectedId) {
    if (mode === 'follow' && state.occupiedAvatars?.has(target)) { notify('Аватар занят другим игроком.', true); return; }
    if (!state.view.setCameraMode(mode, target)) { notify('Выбери фигурку на поле или в списке камеры.', true); return; }
    showCameraPanel(false);
    renderCameraControls();
    if (state.view.isGame) { state.view.canvas.focus?.(); return; }
    notify(mode === 'free'
      ? 'Обзор: WASD и колесо — движение, ЛКМ — сдвиг кадра, ПКМ — взгляд.'
      : 'Камера закреплена за фигуркой: WASD — движение, ПКМ — поворот.');
  }

  function followSelected() {
    const fig = selectedRecord();
    if (!fig) { notify('Сначала выбери фигурку.', true); return; }
    if (state.view.isGame) { setPopover(false); changeCameraMode('follow', fig.id); return; }
    if (!state.view.setCameraMode('follow', fig.id)) return;
    setPopover(false);
    showCameraPanel(false);
    renderCameraControls();
    notify('Камера за фигуркой: WASD — движение, удерживай ПКМ для поворота.');
  }
  return { showCameraPanel, renderCameraControls, returnToTable, resetCamera, changeCameraMode, followSelected };
}
