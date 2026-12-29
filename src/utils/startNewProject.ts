import type { ProjectSaver } from "./projectSaver";

/**
 * Leaves the open project for another page: the create screen ("/editor") or another project. A full
 * navigation is the intended way to reset the editor's state, which is filled once per load. Unsaved work
 * is saved first; if that is not possible the user decides.
 */
export async function leaveProject(saver: ProjectSaver | null, url = "/editor") {
  if (saver && !(await saver.save()) && !window.confirm("This project has changes that are not saved. Leave it and lose them?")) return;
  saver?.close();
  window.location.href = url;
}
