import type http from "node:http";
import express from "express";
import type { DataStorage } from "./storage/storage.d.ts";
import type { WebSocket } from "ws";
export declare class BaseJumper {
    #private;
    constructor(localPath: string, storage: DataStorage);
    get router(): express.Router;
    incomingMessage(socket: WebSocket, request: http.IncomingMessage): Promise<void>;
    shutdown(): Promise<void>;
}
//# sourceMappingURL=basejumper.d.ts.map