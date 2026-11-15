import { $ } from './dom.js';
import { saveProject } from '../storage.js';

export function createFeedback(state) {
  let toastTimer, savingTimer;
  let saveVersion = 0;

  function notify(message, error = false) {
    const el = $('toast');
    el.textContent = message;
    el.classList.toggle('error', error);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), error ? 6000 : 3000);
  }

  function persist() {
    const version = ++saveVersion;
    clearTimeout(savingTimer);
    $('save-status').textContent = '○ Сохранение...';
    savingTimer = setTimeout(async () => {
      try {
        await saveProject(state.project);
        if (version === saveVersion) $('save-status').textContent = state.roomSession ? (state.networkBlocked ? '○ Нет связи с комнатой' : '● Сетевая партия') : '● Сохранено локально';
      } catch (e) {
        if (version === saveVersion) $('save-status').textContent = '! Ошибка сохранения';
        notify('Ошибка сохранения: ' + e.message, true);
      }
    }, 160);
  }

  async function flush() {
    const version = ++saveVersion;
    clearTimeout(savingTimer);
    try {
      await saveProject(state.project);
      if (version === saveVersion) $('save-status').textContent = state.roomSession ? (state.networkBlocked ? '○ Нет связи с комнатой' : '● Сетевая партия') : '● Сохранено локально';
    } catch (error) {
      if (version === saveVersion) $('save-status').textContent = '! Ошибка сохранения';
      throw error;
    }
  }

  return { notify, persist, flush };
}
