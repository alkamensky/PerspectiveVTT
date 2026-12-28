/** PerspectiveVTT Extension SDK v1. MIT — see LICENSE. */
export type Position = { x: number; y: number; z: number };
export type ModelSize = { axis: 'height' | 'width' | 'depth'; value: number };
export type Base = { enabled: boolean; shape: 'circle' | 'custom'; grid: 'square' | 'hex'; size: number; cells: [number, number][]; cellSize: number; diameter: number; height: number; textureId: string | null };
export type Figure = { id: string; name: string; kind: string; category: string; position: Position; rotation: number; scale: number; elevation: number; visible: boolean; assetId: string | null; base?: Base | null; modelSize?: ModelSize | null; mapSize?: { width: number; height: number }; owners: string[] };
export type Config = { perspective?: '2d' | '3d' | 'game' | 'package'; packageId?: string; dimension?: '2d' | '3d'; cinematic?: boolean; cols: number; rows: number; grid: 'square' | 'hex'; cellSize?: number; gridOffsetX?: number; gridOffsetZ?: number; mapWidth?: number; mapHeight?: number; snap: boolean; showGrid: boolean; imageId: string | null; mapId: string | null };
export type FigurePatch = Partial<Pick<Figure, 'name' | 'position' | 'rotation' | 'scale' | 'elevation' | 'visible' | 'base' | 'modelSize' | 'owners'>>;
export type Scope = 'project' | 'scene' | 'figure' | 'gm';
export type EventName = 'scene.change' | 'figures.change' | 'selection.change' | 'storage.change' | 'camera.change' | 'ui.action';
export type Marker = { id: string; shape: 'ring' | 'sphere'; color: string; radius?: number; opacity?: number; position?: Position; figureId?: string };
export interface HollowtableSDK {
  ready: Promise<void>;
  on(name: EventName, callback: (data?: { id: string }) => void | Promise<void>): Promise<() => void>;
  session: { get(): Promise<{ role: 'gm' | 'player'; playerId: string; extensionId: string; apiVersion: 1; permissions: string[] }> };
  scene: {
    get(): Promise<{ id: string; name: string; config: Config }>;
    list(): Promise<{ id: string; name: string }[]>;
    open(id: string): Promise<boolean>;
    update(patch: { name?: string; config?: Partial<Pick<Config, 'cols' | 'rows' | 'grid' | 'snap' | 'showGrid' | 'perspective'>> }): Promise<boolean>;
    getFigures(): Promise<Figure[]>;
    updateFigures(items: (FigurePatch & { id: string })[]): Promise<Figure[]>;
    addFigure(item: FigurePatch & { assetId?: string; category?: 'characters' | 'props' }): Promise<Figure>;
    removeFigures(ids: string[]): Promise<boolean>;
  };
  selection: { get(): Promise<string[]>; set(id: string | null): Promise<boolean> };
  grid: { snap(x: number, z: number): Promise<Pick<Position, 'x' | 'z'> & { col: number; row: number }> };
  storage: {
    get<T = unknown>(scope?: Scope, id?: string): Promise<T | null>;
    getMany<T = unknown>(ids: string[]): Promise<{ id: string; value: T | null }[]>;
    set(scope: Scope, value: unknown, id?: string): Promise<boolean>;
  };
  library: { list(): Promise<{ id: string; name: string; kind: string }[]> };
  camera: { get(): Promise<Record<string, unknown>>; fit(): Promise<boolean>; follow(id: string): Promise<boolean>; release(): Promise<boolean> };
  overlays: { set(items: Marker[]): Promise<boolean>; clear(): Promise<boolean> };
  ui: {
    notify(message: string): Promise<boolean>;
    setActions(items: { id: string; title: string; target: 'toolbar' | 'selection' }[]): Promise<boolean>;
    resize(width: number, height: number): Promise<boolean>;
  };
}
declare global { const HT: HollowtableSDK; }
