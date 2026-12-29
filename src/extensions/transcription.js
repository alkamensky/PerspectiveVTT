// A native panel only. This module never opens an audio endpoint when mounted.
export function activate({ signal, notify }) {
  return {
    async open() {
      if (signal.aborted) return;
      try {
        await window.perspectiveDesktop.openTranscription();
      } catch (error) {
        if (!signal.aborted) notify('Не удалось открыть диктофон. ' + error.message, true);
      }
    },
  };
}
