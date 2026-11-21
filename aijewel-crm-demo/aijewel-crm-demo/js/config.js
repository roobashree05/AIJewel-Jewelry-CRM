/* Same origin as this page. serve-https.js forwards /api, /health, and /socket.io to the backend,
   so https://localhost:8080 and a public HTTPS tunnel use one address. A file:// page still uses the local API. */
window.AIJEWEL_API_BASE = (location.protocol === "http:" || location.protocol === "https:") ? location.origin : "http://localhost:4000";

/* Only needed when the backend runs with AUTH_REQUIRED=true (login on). Paste the sign-in token printed by
   `npm run auth:token -- you@example.com` (run in the backend folder). Treat it like a password and keep this
   site private; leave it empty for local demo/testing. */
window.AIJEWEL_API_TOKEN = "";
