// The engine is loaded by boot.js before the application module is imported.
export const babylon = globalThis.window?.BABYLON;
export function color(hex) { return babylon.Color3.FromHexString(hex); }
export function safeSpan(value, fallback = 1) { return Math.max(Number.isFinite(value) ? value : 0, fallback); }
