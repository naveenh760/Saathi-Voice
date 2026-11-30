// Runtime configuration for split frontend/backend deployments.
// Leave API_BASE_URL empty ("") for same-origin unified hosting (default Docker setup),
// or set to your backend origin (e.g. "https://api.saathivoice.example.com") when deployed separately.
window.SAATHIVOICE_CONFIG = {
  API_BASE_URL: "",
};
