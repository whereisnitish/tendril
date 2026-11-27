/**
 * Single entry point for data access. Components and hooks import `api` from
 * here; it talks to the FastAPI backend (see ./backend.ts).
 */
import { backendApi } from "./backend";
import type { Api } from "./types";

export const api: Api = backendApi;

export { BackendError as ApiError } from "@/lib/backend/client";
export type * from "./types";
