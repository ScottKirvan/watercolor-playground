import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { useApp } from '../app/context';
import { toast } from '../app/toast';
import { precisionNotice } from '../app/precisionNotice';
import { ghostPath } from '../draw/ghost';
import { Icon } from '../ui/Icon';

export function Toast() {
  const text = toast.value;
  return <div class="toast" hidden={text === null}>{text}</div>;
}

/** Dashed outline of where a scripted drawing (text, shape) will land. */
export function Ghost() {
  const d = ghostPath.value;
  return <svg class="ghost" style={{ display: d === null ? 'none' : '' }}><path d={d ?? ''} /></svg>;
}

/** Asks what a dropped image is for, next to where it was dropped. */
export function DropChoice() {
  const app = useApp();
  const drop = app.dropped.value;
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!drop || !node) return;
    const r = node.getBoundingClientRect();
    node.style.left = `${Math.max(8, Math.min(innerWidth - r.width - 8, drop.x - r.width / 2))}px`;
    node.style.top = `${Math.max(8, Math.min(innerHeight - r.height - 8, drop.y - r.height / 2))}px`;
  }, [drop]);
  useEffect(() => {
    if (!drop) return;
    const away = (e: PointerEvent) => { if (!el.current?.contains(e.target as Node)) app.closeDrop(); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [drop, app]);
  return (
    <div ref={el} class="panel drop-choice" hidden={!drop} role="dialog" aria-label="Use the dropped image">
      <button onClick={() => app.resolveDrop('reference')}><Icon name="image" size={16} /><span>Use as reference</span></button>
      <button onClick={() => app.resolveDrop('brush')}><Icon name="brush" size={16} /><span>Make a brush</span></button>
    </div>
  );
}

/** After a reference is imported: should the Fill tool trace it? */
export function FillChoice() {
  const ref = useApp().reference;
  const ask = ref.askFill.value && ref.has.value;
  return (
    <div class="panel fill-choice" hidden={!ask} role="dialog" aria-label="Use the reference for fills">
      <p>Reference added. Use it as the tracing for fills?</p>
      <div class="row">
        <button class="on" onClick={() => ref.useForFill(true)}><Icon name="image" size={16} /><span>Trace for fills</span></button>
        <button onClick={() => ref.useForFill(false)}><span>Just a reference</span></button>
      </div>
    </div>
  );
}

/** Shown while the graphics are lost, and after they come back without the painting. It blocks the app: nothing can be painted meanwhile. */
export function GraphicsDialog() {
  const app = useApp();
  const g = app.graphics.value;
  const lost = g.kind === 'lost', failed = g.kind === 'failed';
  const canSave = (lost || failed) && g.canSave;
  const title = lost ? 'The graphics were interrupted' : failed ? 'The graphics could not be restarted' : 'The painting could not be recovered';
  return (
    <div class="modal-backdrop" hidden={g.kind === 'ok'}>
      <div class="panel precision-dialog" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {lost && <>
          <p>The graphics card was reset or the browser took back its graphics memory. The app is waiting for the graphics to come back.</p>
          <p>{canSave ? 'Your painting is held in memory. You can save what is left as a project file now, or reload the page, which discards it.' : 'There is no painting to save yet. Reload the page if the graphics do not come back.'}</p>
        </>}
        {failed && <>
          <p>The graphics came back but the app could not set them up again. Reload the page.</p>
          {canSave && <p>Your painting is still held in memory. Save what is left as a project file before reloading.</p>}
        </>}
        {g.kind === 'unrecovered' && <>
          <p>The graphics are back, but they were lost before a copy of the painting could be made, so it is gone. You have a blank sheet.</p>
          <p>The app keeps a copy of your painting a moment after you stop painting, and when the page is hidden, so this only happens when the graphics are lost mid-stroke or right after painting begins.</p>
        </>}
        <div class="row">
          {canSave && <button onClick={() => void app.project.save()}><span>Save what is left</span></button>}
          {(lost || failed) && <button class="primary" onClick={() => location.reload()}><span>Reload</span></button>}
          {g.kind === 'unrecovered' && <button class="primary" onClick={() => app.dismissGraphicsNotice()}><span>OK</span></button>}
        </div>
      </div>
    </div>
  );
}

/** Confirms switching the storage precision: it clears the undo history and changes memory use. */
export function PrecisionDialog() {
  const app = useApp();
  const to = app.precisionPrompt.value;
  const [w, h] = app.docSize.value;
  const notice = to ? precisionNotice(to, w, h) : null;
  return (
    <div class="modal-backdrop" hidden={!notice}>
      <div class="panel precision-dialog" role="dialog" aria-modal="true" aria-label={notice?.title ?? 'High precision'}>
        <h2>{notice?.title}</h2>
        {notice?.lines.map(l => <p key={l}>{l}</p>)}
        <div class="row">
          <button onClick={() => app.cancelPrecision()}><span>Cancel</span></button>
          <button class="primary" onClick={() => app.confirmPrecision()}><span>Accept</span></button>
        </div>
      </div>
    </div>
  );
}
