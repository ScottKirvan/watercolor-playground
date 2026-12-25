import { describe, expect, it, vi } from 'vitest';
import type { AppStore } from '../app/store';
import { ProjectStore } from './ProjectStore';

vi.mock('./format', async orig => ({ ...(await orig<typeof import('./format')>()), readProject: vi.fn(async () => ({})) }));
vi.mock('../app/toast', () => ({ showToast: vi.fn() }));

function setup(unsaved: boolean) {
  const openProject = vi.fn(async () => {});
  const app = { hasUnsavedWork: () => unsaved, openProject } as unknown as AppStore;
  const project = new ProjectStore(app);
  return { project, openProject, file: new File(['x'], 'sunset.wcp') };
}

describe('ProjectStore.open', () => {
  it('given a painting with no unsaved work, when a project is opened, then it opens without asking', async () => {
    const { project, openProject, file } = setup(false);
    expect(await project.open(file)).toBe(true);
    expect(openProject).toHaveBeenCalledOnce();
    expect(project.pendingOpen.value).toBeNull();
  });

  it('given unsaved work, when a project is opened, then it waits and nothing is replaced', async () => {
    const { project, openProject, file } = setup(true);
    expect(await project.open(file)).toBe(false);
    expect(openProject).not.toHaveBeenCalled();
    expect(project.pendingOpen.value).toBe(file);
  });

  it('given a waiting project, when the user cancels, then it is dropped and nothing is replaced', async () => {
    const { project, openProject, file } = setup(true);
    await project.open(file);
    project.cancelOpen();
    expect(project.pendingOpen.value).toBeNull();
    expect(openProject).not.toHaveBeenCalled();
  });

  it('given a waiting project, when the user opens without saving, then it opens', async () => {
    const { project, openProject, file } = setup(true);
    await project.open(file);
    project.openWithoutSaving();
    await vi.waitFor(() => expect(openProject).toHaveBeenCalledOnce());
    expect(project.pendingOpen.value).toBeNull();
  });

  it('given a waiting project and a save that fails, when the user saves first, then the project stays waiting and nothing opens', async () => {
    const { project, openProject, file } = setup(true);
    await project.open(file);
    project.save = vi.fn(async () => false);
    await project.saveThenOpen();
    expect(openProject).not.toHaveBeenCalled();
    expect(project.pendingOpen.value).toBe(file);
  });

  it('given a waiting project and a save that succeeds, when the user saves first, then the project opens', async () => {
    const { project, openProject, file } = setup(true);
    await project.open(file);
    project.save = vi.fn(async () => true);
    await project.saveThenOpen();
    expect(openProject).toHaveBeenCalledOnce();
    expect(project.pendingOpen.value).toBeNull();
  });
});
