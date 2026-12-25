import { useEffect, useState } from 'preact/hooks';
import { GraphicsError } from '../engine/errors';
import { ActionBar } from '../components/ActionBar';
import { BrushLibrary } from '../components/BrushLibrary';
import { HandOverlay } from '../components/HandOverlay';
import { HistoryPanel } from '../components/HistoryPanel';
import { DropChoice, FillChoice, Ghost, GraphicsDialog, PrecisionDialog, Toast } from '../components/Overlays';
import { Palette } from '../components/Palette';
import { Paper } from '../components/Paper';
import { PaperPanel } from '../components/PaperPanel';
import { SettingsPanel } from '../components/SettingsPanel';
import { Toolbar } from '../components/Toolbar';
import { ZoomControl } from '../components/ZoomControl';
import { ExportPanel } from '../export/ExportPanel';
import { openLaunchedProjects } from '../project/launchFiles';
import { OpenProjectPrompt } from '../components/OpenProjectPrompt';
import { UpdatePrompt } from '../components/UpdatePrompt';
import { ReferencePanel } from '../reference/ReferencePanel';
import { RefFrame } from '../reference/RefFrame';
import { AppContext, useApp } from './context';
import { useKeyboard } from './keyboard';
import { watchForUpdates } from './serviceWorker';
import { bumpResize } from './resize';
import { describeStartupError, type StartupMessage } from './startupError';
import type { AppStore } from './store';
import { showToast } from './toast';

const numbered = (src: string) => src.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');

/** Everything but the paper: toolbars, panels and overlays. Rendered once the engine exists. */
function Chrome() {
  const app = useApp();
  useKeyboard(app);
  useEffect(() => {
    const onResize = () => { app.resize(); bumpResize(); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [app]);
  return <>
    <Toolbar />
    <BrushLibrary />
    <ActionBar />
    <SettingsPanel />
    <ReferencePanel />
    <PaperPanel />
    <HistoryPanel />
    <ExportPanel />
    <Palette />
    <ZoomControl />
    {[...app.panelTools.values()].map(({ def, tool }) => <def.Panel key={def.id} tool={tool} />)}
    <RefFrame />
    <Ghost />
    <DropChoice />
    <FillChoice />
    <PrecisionDialog />
    <GraphicsDialog />
    <UpdatePrompt />
    <OpenProjectPrompt />
    <HandOverlay />
  </>;
}

export function App() {
  const [app, setApp] = useState<AppStore | null>(null);
  const [error, setError] = useState<StartupMessage | null>(null);

  useEffect(() => {
    if (app && import.meta.env.DEV) (window as unknown as { app: AppStore; engine: unknown }).app = app, (window as unknown as { engine: unknown }).engine = app.engine;
  }, [app]);

  useEffect(() => { if (app) openLaunchedProjects(app); }, [app]);
  useEffect(() => { if (app) watchForUpdates(app.updates); }, [app]);

  if (error) {
    return (
      <div class="error" role="alert">
        <p>{error.message}</p>
        <p class="sub">{error.hint}</p>
        {error.detail && <details><summary>Technical details</summary><pre>{error.detail}</pre></details>}
      </div>
    );
  }

  // drop an image anywhere to use it as the reference or make a brush from it
  const onDragOver = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
  const onDrop = (e: DragEvent) => {
    const files = e.dataTransfer?.files;
    const f = files?.[0];
    if (!f) return;
    e.preventDefault();
    if (files.length > 1) return showToast('Drop one file at a time');
    if (!app?.dropFile(f, e.clientX, e.clientY)) showToast('That file type is not supported');
  };

  return (
    <AppContext.Provider value={app}>
      <div class="app" onDragOver={onDragOver} onDrop={onDrop}>
        <Paper app={app} onReady={setApp} onError={e => {
          console.error(e instanceof GraphicsError && e.source ? `${e.message}\n${numbered(e.source)}` : e);
          setError(describeStartupError(e));
        }} />
        {app && <Chrome />}
        <Toast />
      </div>
    </AppContext.Provider>
  );
}
