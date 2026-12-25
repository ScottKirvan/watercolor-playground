import { useApp } from '../app/context';

/** Opening a project replaces the painting and clears its undo history, so unsaved paint gets a chance to be saved first. */
export function OpenProjectPrompt() {
  const { project } = useApp();
  const pending = project.pendingOpen.value;
  return (
    <div class="modal-backdrop" hidden={!pending}>
      <div class="panel precision-dialog" role="dialog" aria-modal="true" aria-label="Open project">
        <h2>Open {pending?.name}?</h2>
        <p>Opening a project replaces your current painting, and Undo cannot bring it back. Save it first?</p>
        <div class="row">
          <button onClick={() => project.cancelOpen()}><span>Cancel</span></button>
          <button class="danger" onClick={() => project.openWithoutSaving()}><span>Open without saving</span></button>
          <button class="primary" onClick={() => void project.saveThenOpen()}><span>Save, then open</span></button>
        </div>
      </div>
    </div>
  );
}
