export const $ = id => document.getElementById(id);
export function html(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c])); }
export function gridLabel(type) { return type === 'hex' ? 'Гексы' : 'Квадраты'; }
export function niceName(name) { return (name || 'Без названия').replace(/\.(glb|fbx|png|jpe?g|webp)$/i, ''); }
export const CATEGORIES = {
  scenes: { title: 'Сцены', sub: 'Выбери сцену, чтобы перейти к ней', icon: '▧', kicker: 'ИГРОВЫЕ ПРОСТРАНСТВА' },
  maps: { title: 'Карты', sub: 'Перетащи текстуру или 3D-карту на стол', icon: '▰', kicker: 'ПОВЕРХНОСТИ И КАРТЫ' },
  characters: { title: 'Персонажи', sub: 'Перетащи фигурку на стол или нажми для добавления', icon: '♟', kicker: 'МИНИАТЮРЫ И ПЕРСОНАЖИ' },
  props: { title: 'Объекты', sub: 'Украшения, мебель и отдельные GLB-модели', icon: '◈', kicker: 'ДЕКОРАЦИИ И ПРЕДМЕТЫ' },
};
