import { Server as IOServer } from "socket.io";
import { Server as HTTPServer } from "http";
import { isAllowedOrigin } from "../utils/cors";
import { config } from "../config";
import { verifyJwt } from "../auth/auth";

let io: IOServer | null = null;

export function initRealtime(server: HTTPServer) {
  io = new IOServer(server, {
    cors: { origin: (origin, cb) => cb(null, isAllowedOrigin(origin)) },
  });
  // With login on, the live feed (customer messages!) needs the same token as the REST API.
  if (typeof (io as any).use === "function") {
    io.use((socket, next) => {
      if (!config.auth.required) return next();
      const token = String((socket.handshake as any)?.auth?.token || "");
      if (verifyJwt(token, config.auth.jwtSecret)) return next();
      next(new Error("unauthorized"));
    });
  }
  io.on("connection", (socket) => {
    console.log("[realtime] client connected:", socket.id);
  });
  return io;
}

/** Emit a real event to every connected dashboard client. Call this from
 *  the webhook handler (incoming message/status/call) and from outbound
 *  send routes — this is what makes "no manual refresh" actually true. */
export function emit(event: string, payload: unknown) {
  if (!io) return;
  io.emit(event, payload);
}
