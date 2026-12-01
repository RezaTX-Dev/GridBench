import { MODEL_IDS, MODEL_INFO, type ModelId, type SavedConfig, type StudyConfig } from "@/lib/study-config";
import { Save, Trash2, Upload } from "lucide-react";

type Props = {
  config: StudyConfig;
  setConfig: (config: StudyConfig) => void;
  busCount: number;
  presets: SavedConfig[];
  presetName: string;
  setPresetName: (name: string) => void;
  presetId: string;
  setPresetId: (id: string) => void;
  onSave: () => void;
  onLoad: () => void;
  onDelete: () => void;
  saving: boolean;
  message: string;
};

export default function TrainingControls(props: Props) {
  const { config, setConfig, busCount, presets, presetName, setPresetName, presetId, setPresetId, onSave, onLoad, onDelete, saving, message } = props;
  const toggleModel = (id: ModelId) => {
    const selected = config.selectedModels.includes(id) ? config.selectedModels.filter(m => m !== id) : [...config.selectedModels, id];
    setConfig({ ...config, selectedModels: selected });
  };
  const updateGlobal = (key: "trainingSamples" | "seed", value: number) => setConfig({ ...config, [key]: value });
  const updateSetting = (id: ModelId, key: string, value: number) => setConfig({
    ...config,
    modelSettings: { ...config.modelSettings, [id]: { ...config.modelSettings[id], [key]: value } },
  });

  return <section className="panel training-panel" id="training-controls">
    <div className="panel-head"><div><div className="panel-title">TRAINING CONFIGURATION</div><div className="panel-sub">Select models and tune per-model compute budgets</div></div><span className="small-tag">SAVED PER ACCOUNT</span></div>
    <div className="global-controls">
      <label>Training scenarios<input type="number" min={8} max={256} value={config.trainingSamples} onChange={e => updateGlobal("trainingSamples", Number(e.target.value))}/></label>
      <label>Random seed<input type="number" min={1} max={2147483647} value={config.seed} onChange={e => updateGlobal("seed", Number(e.target.value))}/></label>
      <span className="global-note">The reference DC-OPF is solved independently; these settings apply to selected neural models.</span>
    </div>
    <div className="operator-grid">{MODEL_IDS.map(id => {
      const info = MODEL_INFO[id]; const setting = config.modelSettings[id]; const checked = config.selectedModels.includes(id);
      return <article className={`operator-card ${checked ? "operator-enabled" : ""}`} key={id}>
        <label className="operator-title"><input type="checkbox" checked={checked} onChange={() => toggleModel(id)}/><span><b>{info.name}</b><small>{info.short}</small></span></label>
        <p>{info.description}</p>
        <div className="operator-fields">
          <label>Epoch cap<input type="number" min={1} max={1000} value={setting.epochs} onChange={e => updateSetting(id,"epochs",Number(e.target.value))}/></label>
          <label>Time limit · s<input type="number" min={1} max={120} value={setting.timeLimitSeconds} onChange={e => updateSetting(id,"timeLimitSeconds",Number(e.target.value))}/></label>
          <label>Learning rate<input type="number" min={0.00001} max={0.1} step={0.0001} value={setting.learningRate} onChange={e => updateSetting(id,"learningRate",Number(e.target.value))}/></label>
          <label>Hidden width<input type="number" min={4} max={128} value={setting.hiddenWidth} onChange={e => updateSetting(id,"hiddenWidth",Number(e.target.value))}/></label>
          {id === "fno" && <><label>Fourier modes<input type="number" min={1} max={128} value={setting.modes ?? 12} onChange={e => updateSetting(id,"modes",Number(e.target.value))}/></label><label>FNO layers<input type="number" min={1} max={6} value={setting.layers ?? 3} onChange={e => updateSetting(id,"layers",Number(e.target.value))}/></label></>}
          {id === "wno" && <label>Wavelet levels<input type="number" min={1} max={8} value={setting.waveletLevels ?? 3} onChange={e => updateSetting(id,"waveletLevels",Number(e.target.value))}/></label>}
          {id === "lno" && <label>Laplace poles<input type="number" min={1} max={16} value={setting.poleCount ?? 8} onChange={e => updateSetting(id,"poleCount",Number(e.target.value))}/></label>}
          {id === "deeponet" && <><label>Sensor count<input type="number" min={2} max={busCount} value={Math.min(setting.sensorCount ?? busCount, busCount)} onChange={e => updateSetting(id,"sensorCount",Number(e.target.value))}/></label><label>Latent width<input type="number" min={4} max={128} value={setting.latentWidth ?? 32} onChange={e => updateSetting(id,"latentWidth",Number(e.target.value))}/></label></>}
        </div>
      </article>;
    })}</div>
    <div className="preset-row">
      <div className="preset-name"><label>Configuration name<input value={presetName} maxLength={80} placeholder="e.g. 118-bus operator sweep" onChange={e => setPresetName(e.target.value)}/></label></div>
      <div className="preset-select"><label>Saved configurations<select value={presetId} onChange={e => setPresetId(e.target.value)}><option value="">Choose a saved configuration…</option>{presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
      <button className="preset-button" onClick={onLoad} disabled={!presetId}><Upload size={13}/> Load</button>
      <button className="preset-button primary" onClick={onSave} disabled={saving || !presetName.trim()}><Save size={13}/>{saving ? "Saving…" : "Save settings"}</button>
      <button className="preset-button danger" onClick={onDelete} disabled={!presetId} title="Delete selected saved configuration"><Trash2 size={13}/></button>
    </div>
    {message && <div className="preset-message">{message}</div>}
    {!config.selectedModels.length && <div className="error-banner">Select at least one neural method before running a comparison.</div>}
  </section>;
}
