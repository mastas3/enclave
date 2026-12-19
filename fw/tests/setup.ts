import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { Socket } from "node:net";
import { Socket as DatagramSocket } from "node:dgram";
import { vi } from "vitest";

function refuseNetwork(): never {
  throw new Error("Network access is forbidden in module-c tests");
}

vi.spyOn(globalThis, "fetch").mockImplementation(refuseNetwork);
vi.spyOn(http, "request").mockImplementation(refuseNetwork);
vi.spyOn(http, "get").mockImplementation(refuseNetwork);
vi.spyOn(https, "request").mockImplementation(refuseNetwork);
vi.spyOn(https, "get").mockImplementation(refuseNetwork);
vi.spyOn(tls, "connect").mockImplementation(refuseNetwork);
vi.spyOn(Socket.prototype, "connect").mockImplementation(refuseNetwork);
vi.spyOn(DatagramSocket.prototype, "send").mockImplementation(refuseNetwork);
