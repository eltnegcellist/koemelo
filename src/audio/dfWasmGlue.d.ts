export interface DeepFilterOptions {
  attenuationLimit?: number;
  wasmUrl?: string;
  model?: Uint8Array;
}

export declare class DeepFilter {
  readonly frameLength: number;
  readonly sampleRate: number;
  static create(options?: DeepFilterOptions): Promise<DeepFilter>;
  process(frame: Float32Array): Float32Array;
  setAttenuationLimit(db: number): void;
  setPostFilterBeta(beta: number): void;
  destroy(): void;
}
