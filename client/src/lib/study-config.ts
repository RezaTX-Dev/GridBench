export const MODEL_IDS = ["mlp", "fno", "wno", "lno", "deeponet"] as const;
export type ModelId = typeof MODEL_IDS[number];
export type ModelSetting = {
  epochs: number;
  timeLimitSeconds: number;
  learningRate: number;
  hiddenWidth: number;
  modes?: number;
  layers?: number;
  waveletLevels?: number;
  poleCount?: number;
  sensorCount?: number;
  latentWidth?: number;
};
export type StudyConfig = {
  busCount: number;
  selectedModels: ModelId[];
  trainingSamples: number;
  seed: number;
  modelSettings: Record<ModelId, ModelSetting>;
};
export type SavedConfig = { id: string; name: string; config: StudyConfig; createdAt: string; updatedAt?: string };
export const MODEL_INFO: Record<ModelId, { name: string; short: string; description: string }> = {
  mlp: { name: "MLP", short: "Dense baseline", description: "Fully connected network trained on synthetic operating points." },
  fno: { name: "FNO", short: "Fourier Neural Operator", description: "Learns global patterns through truncated Fourier modes." },
  wno: { name: "WNO", short: "Wavelet Neural Operator", description: "Uses Haar wavelets to represent multiscale bus-index patterns." },
  lno: { name: "LNO", short: "Laplace Neural Operator", description: "Pole–residue operator prototype with learned Laplace-domain modes." },
  deeponet: { name: "DeepONet", short: "Deep Operator Network", description: "Branch/trunk operator with configurable sensor count." },
};
export function defaultStudyConfig(busCount = 14): StudyConfig {
  return {
    busCount,
    selectedModels: [...MODEL_IDS],
    trainingSamples: 24,
    seed: 7,
    modelSettings: {
      mlp: { epochs: 180, timeLimitSeconds: 30, learningRate: 0.008, hiddenWidth: 32 },
      fno: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 16, modes: 12, layers: 3 },
      wno: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 16, waveletLevels: 3 },
      lno: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 12, poleCount: 8 },
      deeponet: { epochs: 120, timeLimitSeconds: 30, learningRate: 0.003, hiddenWidth: 48, sensorCount: Math.min(64, busCount), latentWidth: 32 },
    },
  };
}
