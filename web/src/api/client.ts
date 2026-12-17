import { ApiError } from "./errors";
import { setUnauthorizedHandler } from "./http";
import { createLocalApi } from "./local";
import { createRemoteApi } from "./remote";
import type { LeoApi } from "./types";
import { t } from "../strings";

export { ApiError, setUnauthorizedHandler };

const localBundle = import.meta.env.VITE_STORAGE_MODE === "local" ? createLocalApi() : null;

export const isLocalMode = localBundle !== null;

export const api: LeoApi = localBundle ? localBundle.api : createRemoteApi();

export function exportLocalBackup(): Promise<string> {
  if (!localBundle) throw new ApiError("Säkerhetskopia finns bara när appen körs lokalt på enheten", 400, "local_only");
  return localBundle.exportBackup();
}

export function importLocalBackup(text: string): Promise<void> {
  if (!localBundle) throw new ApiError("Säkerhetskopia finns bara när appen körs lokalt på enheten", 400, "local_only");
  return localBundle.importBackup(text);
}

export function errorText(err: unknown, fallback: string = t("state.saveError")): string {
  return err instanceof ApiError && err.message ? err.message : fallback;
}
