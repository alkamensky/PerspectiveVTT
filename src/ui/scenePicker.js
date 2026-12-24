import { $ } from './dom.js';
import { createDisclosure } from './disclosure.js';

export function createScenePicker({ state, openScene, showLibrary, refreshCameraBlock, notify }) {
  const panel = $('scene-dropdown'), list = $('scene-dropdown-list');
  function render() {
    list.replaceChildren();
    for (const scene of state.project.scenes) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'scene-choice';
      button.setAttribute('role', 'menuitemradio'); button.setAttribute('aria-checked', String(scene.id === state.active?.id));
      button.dataset.scene = scene.id;
      const name = document.createElement('span'); name.textContent = scene.name;
      const selected = document.createElement('span'); selected.className = 'scene-current'; selected.setAttribute('aria-hidden', 'true'); selected.textContent = scene.id === state.active?.id ? '✓' : '';
      button.append(name, selected);
      button.onclick = async () => {
        if (state.uiBusy) { notify('Дождись окончания загрузки сцены.'); return; }
        menu.close();
        try {
          if (scene.id !== state.active?.id) await openScene(scene.id);
          if (scene.config.perspective === 'package') document.querySelector('#package-stage iframe')?.focus();
          else state.view.canvas.focus();
        }
        catch (error) { notify(error.message, true); }
      };
      list.append(button);
    }
  }
  const menu = createDisclosure({ id: 'scenes', root: $('scene-picker'), trigger: $('active-scene-button'), panel,
    onOpen: render, onChange: open => { state.sceneMenu = open; refreshCameraBlock(); } });
  $('scene-library').onclick = () => { menu.close(); showLibrary(true, 'scenes'); };
  return menu;
}
