/**
 * Resolves backend API URLs so the static frontend works seamlessly both
 * same-origin (unified server) and cross-origin (split frontend/backend deployment).
 */
export function getApiBaseUrl() {
  if (typeof window === "undefined") return "";
  try {
    const params = new URLSearchParams(window.location.search);
    const paramApi = (params.get("api") || "").trim();
    if (paramApi) return paramApi.replace(/\/+$/, "");
  } catch {
    // Ignore URLSearchParams errors
  }
  const configured = (window.SAATHIVOICE_CONFIG?.API_BASE_URL || "").trim();
  return configured ? configured.replace(/\/+$/, "") : "";
}

export function apiUrl(path) {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${cleanPath}` : cleanPath;
}
