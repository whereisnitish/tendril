/**
 * Runtime configuration from public environment variables.
 *
 * NEXT_PUBLIC_API_BASE_URL  FastAPI base URL, e.g. http://localhost:8000/api/v1
 * NEXT_PUBLIC_WS_URL        WebSocket endpoint, e.g. ws://localhost:8000/ws
 */
export const APP_NAME = "Tendril";
export const REPO_URL = "https://github.com/whereisnitish/tendril";

const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

export const config = {
  apiBaseUrl,
  wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? "",
} as const;
