interface Member { id: string; name: string; role: 'gm' | 'player' }
interface SceneContext {
  me: Member;
  members: Member[];
  scene: { id: string; title: string; dimension: '2d' | '3d' };
  state: Record<string, unknown>;
  online: boolean;
}
declare const PVTT: {
  readonly version: 1;
  readonly context: SceneContext;
  asset(path: string): string;
  onChange(fn: (context: SceneContext) => void): () => void;
  onMessage(fn: (event: { from: Member; data: unknown }) => void): () => void;
  send(data: unknown): void;
  save(state: Record<string, unknown>): void;
};
