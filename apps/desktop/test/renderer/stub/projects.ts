import { ipcContract, type Project } from "@problem/shared";
import { makeProject } from "./factories.ts";
import { fail, ok, type StubHandlers } from "./types.ts";

export const projectsHandlers = {
  "projects:list": ({ state }) =>
    state.listError ? fail(state.listError) : ok([...state.projects]),
  "projects:create": (ctx, raw) => {
    const { state } = ctx;
    if (state.createError) return fail(state.createError);
    const { path, name } = ipcContract["projects:create"].input.parse(raw);
    const project = makeProject(`new-${ctx.nextId()}`, name ?? path.split("/").at(-1) ?? path, {
      path,
    });
    state.projects.push(project);
    return ok(project);
  },
  "projects:update": ({ state }, raw) => {
    const { projects } = state;
    const { id, patch } = ipcContract["projects:update"].input.parse(raw);
    const index = projects.findIndex((p) => p.id === id);
    const current = projects[index];
    if (!current) return fail({ code: "project_not_found", message: "Project not found" });
    if (state.updateError) return fail(state.updateError);
    const updated: Project = {
      ...current,
      name: patch.name ?? current.name,
      reviewPrompt: patch.reviewPrompt ?? current.reviewPrompt,
      changeFilters: patch.changeFilters ?? current.changeFilters,
    };
    projects[index] = updated;
    return ok(updated);
  },
  "projects:remove": ({ state }, raw) => {
    const { id } = ipcContract["projects:remove"].input.parse(raw);
    const index = state.projects.findIndex((p) => p.id === id);
    if (index < 0) return fail({ code: "project_not_found", message: "Project not found" });
    if (state.deleteError) return fail(state.deleteError);
    state.projects.splice(index, 1);
    return ok(null);
  },
  "dialog:pickFolder": ({ state }) => ok(state.pickedFolder),
  "projects:branches": ({ state }) => ok(state.branches),
} satisfies StubHandlers;
