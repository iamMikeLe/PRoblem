import type { CreateProjectRequest, Project, UpdateProjectRequest } from "@problem/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";

export const projectsKey = ["projects"] as const;

export function useProjects() {
  return useQuery({
    queryKey: projectsKey,
    queryFn: (): Promise<Project[]> => api.projects.list(),
  });
}

export function useCreateProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProjectRequest) => api.projects.create(body),
    onSuccess: () => client.invalidateQueries({ queryKey: projectsKey }),
  });
}

export function useUpdateProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateProjectRequest }) =>
      api.projects.update(id, body),
    onSuccess: () => client.invalidateQueries({ queryKey: projectsKey }),
  });
}

/** "Trust this project's git again": the main process re-reads the folder and lifts the block. */
export function useTrustProjectGit() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => api.projects.trustGit(projectId),
    onSuccess: () => client.invalidateQueries({ queryKey: projectsKey }),
  });
}

/** What trusting would record; read when the confirmation opens. */
export function useTrustPreview(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["projects", projectId, "trust-preview"],
    queryFn: () => api.projects.trustPreview(projectId),
    enabled,
    gcTime: 0,
  });
}

export function useDeleteProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.projects.remove(id),
    onSuccess: () => client.invalidateQueries({ queryKey: projectsKey }),
  });
}
