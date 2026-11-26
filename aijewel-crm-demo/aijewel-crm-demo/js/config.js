/* Same origin as this page. serve-https.js forwards /api, /health, and /socket.io to the backend,
   so https://localhost:8080 and a public HTTPS tunnel use one address. A file:// page still uses the local API. */
window.AIJEWEL_API_BASE = (location.protocol === "http:" || location.protocol === "https:") ? location.origin : "http://localhost:4000";

/* Optional token override for automation. Prefer the Sign-in screen (sessionStorage) when AUTH_REQUIRED=true.
   Leave empty for normal login. Do not commit real tokens. */
window.AIJEWEL_API_TOKEN = "";
