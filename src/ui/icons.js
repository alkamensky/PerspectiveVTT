// Only internal, fixed icon names are used here; asset names never become markup.
export function hudIcon(name) {
  const icons = ['scene', 'map', 'pawn', 'cube', 'folder', 'camera', 'plus', 'puzzle', 'settings', 'initiative', 'dice', 'heart', 'music', 'book', 'measure', 'microphone'];
  if (!icons.includes(name)) throw new Error(`Unknown HUD icon: ${name}`);
  return `<svg class="hud-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="./src/ui/icons.svg#${name}"></use></svg>`;
}
