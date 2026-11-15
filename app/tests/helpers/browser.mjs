import { readFileSync } from 'node:fs';

// Minimal DOM adapter for module wiring tests, not a replacement for visual browser QA.
class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.children = [];
    this.listeners = new Map();
    this.clientWidth = 800;
    this.clientHeight = 600;
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name), remove: name => classes.delete(name),
      contains: name => classes.has(name),
      toggle(name, on = !classes.has(name)) { on ? classes.add(name) : classes.delete(name); },
    };
  }
  get options() { return this.children; }
  get value() { return this.currentValue ?? this.children[0]?.value ?? ''; }
  set value(value) { this.currentValue = value; }
  add(option) { this.children.push(option); }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; this.currentValue = undefined; }
  setAttribute(name, value) { this[name] = value; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  async fire(type, properties = {}) {
    const event = { target: this, button: 0, preventDefault() {}, stopPropagation() {}, ...properties };
    if (this['on' + type]) await this['on' + type](event);
    for (const listener of this.listeners.get(type) || []) await listener(event);
  }
}

export function fakeBrowser(Babylon) {
  const elements = new Map();
  const nodes = [];
  const markup = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  for (const match of markup.matchAll(/<([\w-]+)\b([^>]*)>/g)) {
    const node = new Element(match[1]);
    const attrs = match[2];
    node.hidden = /\bhidden\b/.test(attrs);
    for (const attr of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) {
      if (attr[1].startsWith('data-')) node.dataset[attr[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = attr[2];
      else node[attr[1]] = attr[2];
    }
    if (node.id) elements.set(node.id, node);
    nodes.push(node);
  }
  const document = new EventTarget();
  document.pointerLockElement = null;
  document.getElementById = id => elements.get(id) || null;
  document.createElement = tag => new Element(tag);
  document.querySelectorAll = selector => {
    const key = selector.slice(6, -1).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    return nodes.filter(node => key in node.dataset);
  };
  const window = new EventTarget();
  window.BABYLON = { ...Babylon, Engine: Babylon.NullEngine };
  window.setTimeout = setTimeout;
  const saved = new Map();
  const storage = { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) };
  const indexedDB = { open() {
    const request = {};
    queueMicrotask(() => {
      request.result = { close() {}, transaction() {
        return { objectStore() { return { getAll() {
          const result = {};
          queueMicrotask(() => { result.result = []; result.onsuccess(); });
          return result;
        } }; } };
      } };
      request.onsuccess();
    });
    return request;
  } };
  Object.assign(globalThis, {
    window, document, indexedDB, localStorage: storage, sessionStorage: storage,
    Option: class { constructor(text, value) { this.text = text; this.value = value; } },
    HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {},
    confirm: () => true,
  });
  return { elements, nodes, saved };
}

export const settleUI = () => new Promise(resolve => setImmediate(resolve));
