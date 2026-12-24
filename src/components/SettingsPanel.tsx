import { useApp } from '../app/context';
import { DEFAULT_PARAMS, type Params } from '../engine/Engine';
import { Panel } from '../ui/Panel';
import { Seg } from '../ui/Seg';
import { SliderRows, type SliderSpec } from '../ui/Slider';

const SLIDERS: SliderSpec<Params>[] = [
  { key: 'size', label: 'Size' },
  { key: 'water', label: 'Water' },
  { key: 'load', label: 'Pigment' },
  { key: 'flow', label: 'Flow' },
  { key: 'bleed', label: 'Bleed' },
  { key: 'edge', label: 'Edges' },
  { key: 'granulation', label: 'Grain' },
  { key: 'dry', label: 'Dry speed' },
];

export function SettingsPanel() {
  const app = useApp();
  const on = app.highPrecision.value.on;
  const support = app.engine.float32Storage;
  return (
    <Panel class="settings" open={app.popover.value === 'settings'}>
      <div class="slider hand-row" title="Paint with your hand in front of the camera: pinch to paint, rest on a button to press it">
        <span>Hand</span>
        <Seg label="Hand painting" options={[{ id: false, label: 'Off' }, { id: true, label: 'On' }]}
          value={app.handEnabled.value} onChange={v => void app.setHandMode(v)} />
      </div>
      {app.handStatus.value === 'loading' && <span class="note">Starting the camera and loading the hand model…</span>}
      <div class="slider hand-row" title="Experimental: keep the paint as 32-bit numbers instead of 16-bit ones">
        <span>High precision</span>
        <Seg label="High precision" options={[{ id: false, label: 'Off' }, { id: true, label: 'On', disabled: !support.ok && !on }]}
          value={on} onChange={v => app.requestPrecision(v ? 'float32' : 'half')} />
      </div>
      {!support.ok && !on && <span class="note">High precision is unavailable: {support.reason}</span>}
      <SliderRows spec={SLIDERS} settings={app.params.value} onChange={p => app.setParams(p)} />
      <button class="reset" onClick={() => app.setParams(DEFAULT_PARAMS)}>Reset</button>
    </Panel>
  );
}
