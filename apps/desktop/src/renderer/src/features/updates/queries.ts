import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";

/** Shown (short form in the title bar) when the app has not quit a minute after the restart click. */
export const SLOW_RESTART =
  "Restart is taking long; quit PRoblem and reopen it to finish updating.";

export const updateInfoKey = ["updates"] as const;

/** The running version and the update state; `app.update` events keep it current (`useAppEvents`). */
export function useUpdateInfo() {
  return useQuery({ queryKey: updateInfoKey, queryFn: () => api.updates.get() });
}

export function useCheckForUpdates() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.updates.check(),
    onSuccess: () => client.invalidateQueries({ queryKey: updateInfoKey }),
  });
}

/** Quits and installs the downloaded update. Only called from a click. */
export function useInstallUpdate() {
  return useMutation({ mutationFn: () => api.updates.install() });
}
