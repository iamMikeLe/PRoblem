import { ipcContract, type Project } from "@problem/shared";
import { makeProject } from "./factories.ts";
import { fail, ok, type StubHandler } from "./types.ts";

export const handleProjects: StubHandler = (ctx, channel, raw) => {
  const { state } = ctx;
  const { projects } = state;
  switch (channel) {
    case "projects:list":
      return state.listError ? fail(state.listError) : ok([...projects]);
    case "projects:create": {
      if (state.createError) return fail(state.createError);
      const { path, name } = ipcContract[channel].input.parse(raw);
      const project = makeProject(`new-${ctx.nextId()}`, name ?? path.split("/").at(-1) ?? path, {
        path,
      });
      projects.push(project);
      return ok(project);
    }
    case "projects:update": {
      const { id, patch } = ipcContract[channel].input.parse(raw);
      const filtersOnly = patch.changeFilters;
      const index = projects.findIndex((p) => p.id === id);
      const current = projects[index];
      if (!current) return fail({ code: "project_not_found", message: "Project not found" });
      if (state.updateError) return fail(state.updateError);
      const updated: Project = {
        ...current,
        name: patch.name ?? current.name,
        reviewPrompt: patch.reviewPrompt ?? current.reviewPrompt,
        changeFilters: filtersOnly ?? current.changeFilters,
      };
      projects[index] = updated;
      return ok(updated);
    }
    case "projects:remove": {
      const { id } = ipcContract[channel].input.parse(raw);
      const index = projects.findIndex((p) => p.id === id);
      if (index < 0) return fail({ code: "project_not_found", message: "Project not found" });
      if (state.deleteError) return fail(state.deleteError);
      projects.splice(index, 1);
      return ok(null);
    }
    case "dialog:pickFolder":
      return ok(state.pickedFolder);
    case "projects:branches":
      return ok(state.branches);
    default:
      return undefined;
  }
};
