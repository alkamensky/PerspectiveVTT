// Both examples use the same three switches. Every peer can propose
// an action. Only the GM validates it and writes the shared checkpoint.
const root = document.querySelector('#app');
const style = document.createElement('style');
style.textContent = `
  #app{position:relative;overflow:hidden;font-family:system-ui,sans-serif}
  canvas{display:block;width:100%;height:100%;touch-action:none}
  .legend{position:absolute;inset:auto 0 0;text-align:center;padding:80px 0 34px;background:linear-gradient(transparent,#051a2bc9);pointer-events:none}
  h1{font-size:clamp(24px,3vw,40px);font-family:Georgia,serif;font-weight:400;margin:4px 0 8px;color:#fff4da}
  #count{color:#ffd69a;text-transform:uppercase;letter-spacing:3px;font-size:12px;font-weight:700}
  #hint{font-size:14px;color:#e3f4fa}
  #reset{position:absolute;bottom:32px;right:28px;border:1px solid #bfdde055;color:white;padding:10px 15px;border-radius:10px;background:#08283ca0;cursor:pointer}
  .lamp{border-radius:100%;background:#ffeeca22;border:2px solid #ffefbf;box-shadow:0 0 0 5px #ffe4a022,0 1px 5px #06203266;position:absolute;cursor:pointer;transform:translate(-50%,-50%);width:44px;height:44px;transition:background .3s}
  .lamp:hover,.lamp:focus-visible{background:#ffdf8d55;outline:2px solid white;outline-offset:6px}
  .lamp[aria-pressed=true]{background:#ffdb8177;box-shadow:0 0 26px 8px #ffc758;border-color:#fff9b4}
`;
document.head.append(style);
root.innerHTML = '<canvas></canvas><div class="legend"><span id="count"></span><h1></h1><div id="hint"></div></div><button id="reset">Сначала</button>';
export const canvas = root.querySelector('canvas');
export const lights = [false, false, false];
export const pins = lights.map((_, i) => {
  const button = document.createElement('button');
  button.className = 'lamp';
  button.ariaLabel = 'Зажечь маяк ' + (i + 1);
  button.onclick = () => PVTT.send({ light: i });
  root.append(button);
  return button;
});
const reset = root.querySelector('#reset');
reset.onclick = () => { lights.fill(false); PVTT.save({ lights }); };
function render({ scene, state, members, me }) {
  root.querySelector('h1').textContent = scene.title;
  reset.hidden = me.role !== 'gm';
  for (let i = 0; i < 3; i++) {
    lights[i] = state.lights?.[i] === true;
    pins[i].setAttribute('aria-pressed', String(lights[i]));
  }
  const count = lights.filter(Boolean).length;
  root.querySelector('#count').textContent = 'Маяки  ' + count + ' / 3  ·  В игре  ' + members.length;
  root.querySelector('#hint').textContent = count === 3 ? 'Путь в гавань открыт' : 'Зажгите вместе три маяка';
}
render(PVTT.context);
PVTT.onChange(render);
PVTT.onMessage(({ data }) => {
  const i = data?.light;
  if (PVTT.context.me.role !== 'gm' || !Number.isInteger(i) || i < 0 || i > 2 || lights[i]) return;
  lights[i] = true;
  PVTT.save({ lights });
});
