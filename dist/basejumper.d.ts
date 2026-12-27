import type http from "node:http";
import express from "express";
import type { AuthenticatedUser, DataStorage } from "./storage/storage.d.ts";
import type { WebSocket } from "ws";
/**
 * Server-side WebSocket service for JSON storage, authentication, and subscriptions.
 */
export declare class BaseJumper {
    #private;
    private static isObject;
    private static derivePasswordHash;
    private securityRoot;
    private authenticateUser;
    private changeUserPassword;
    private createUser;
    static createUser(storage: DataStorage, username: string, password: string, admin?: boolean): Promise<AuthenticatedUser | null>;
    /**
     * Creates a service and an Express router for the browser client assets.
     * @param localPath Directory containing the `public` client files.
     * @param storage Storage provider used for data and authentication.
     */
    constructor(localPath: string, storage: DataStorage);
    /**
     * Express router that serves the public client files.
     */
    get router(): express.Router;
    /**
     * Registers a WebSocket connection to receive database requests.
     * Each connection maintains its own authentication state and subscriptions.
     * @param socket WebSocket accepted by the HTTP server.
     * @param request HTTP upgrade request associated with the WebSocket.
     * @returns Resolves after the socket handlers are registered.
     */
    incomingMessage(socket: WebSocket, request: http.IncomingMessage): Promise<void>;
    /**
     * Closes all connected WebSockets and clears their authentication state.
     * @returns Resolves after connected sockets have been asked to close.
     */
    shutdown(): Promise<void>;
}
//# sourceMappingURL=basejumper.d.ts.map