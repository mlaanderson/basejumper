import type http from "node:http";
import express from "express";
import type { AuthenticatedUser, DataStorage, DataType } from "./storage/storage.d.ts";
import path from "node:path";
import type { WebSocket } from "ws";

type DataMessage = {
    action?: string;
    type?: string;
    event?: string;
    operation?: string;
    key?: string;
    path?: string;
    value?: DataType;
    id?: string;
    username?: string;
    password?: string;
    currentPassword?: string;
    newPassword?: string;
    admin?: boolean;
};

/**
 * Server-side WebSocket service for JSON storage, authentication, and subscriptions.
 */
export class BaseJumper {
    #localPath: string;
    #router: express.Router;
    #storage: DataStorage;
    #subscriptions = new Map<WebSocket, Map<string, string>>();
    #authenticatedUsers = new Map<WebSocket, AuthenticatedUser>();
    readonly #protectedSection = "#security";

    /**
     * Creates a service and an Express router for the browser client assets.
     * @param localPath Directory containing the `public` client files.
     * @param storage Storage provider used for data and authentication.
     */
    constructor(localPath: string, storage: DataStorage) {
        this.#localPath = localPath;
        this.#router = express.Router();
        this.#storage = storage;

        this.#router.use(express.static(path.join(this.#localPath, "public")));
    }

    /**
     * Express router that serves the public client files.
     */
    get router() {
        return this.#router;
    }

    /**
     * Converts slash, dot, and bracket-index paths into the internal dot format.
     * Empty paths and `/` represent the root.
     * @param key Client-supplied storage path.
     * @returns Normalized path.
     */
    #normalizeKey(key: string): string {
        if (!key || key === "/") return "";
        return key.trim()
            .replace(/^\//, "")
            .replace(/\//g, ".")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/^\.+/, "");
    }

    /**
     * Checks whether a path targets the reserved top-level security section.
     * @param key Storage path to check.
     * @returns Whether the path is `#security` or one of its descendants.
     */
    #isProtectedKey(key: string): boolean {
        const normalized = this.#normalizeKey(key);
        return normalized === this.#protectedSection
            || normalized.startsWith(`${this.#protectedSection}.`);
    }

    /**
     * Checks whether a path resolves to the root document.
     * @param key Storage path to check.
     * @returns Whether the normalized path is empty.
     */
    #isRootKey(key: string): boolean {
        return this.#normalizeKey(key) === "";
    }

    /**
     * Creates the standard error used for protected-section access attempts.
     * @returns Access-denied error.
     */
    #protectedKeyError(): Error {
        return new Error(`Access to protected "${this.#protectedSection}" section is forbidden`);
    }

    /**
     * Gets the user authenticated on a socket or rejects the operation.
     * @param socket WebSocket whose authentication state is checked.
     * @returns Authenticated user for the connection.
     * @throws Error when the socket has no authenticated user.
     */
    #requireAuthenticated(socket: WebSocket): AuthenticatedUser {
        const user = this.#authenticatedUsers.get(socket);
        if (!user) throw new Error("Login required");
        return user;
    }

    /**
     * Removes the protected section from an object returned for a root read.
     * Non-object values are returned unchanged.
     * @param value Value returned by the storage provider.
     * @returns Value safe to send to a client.
     */
    #redactSecurity(value: DataType): DataType {
        if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
        const redacted: Record<string, DataType> = { ...value };
        delete redacted[this.#protectedSection];
        return redacted;
    }

    /**
     * Sends a JSON-encoded response only while the socket is open.
     * @param socket Destination WebSocket.
     * @param message Response payload.
     */
    #send(socket: WebSocket, message: Record<string, unknown>): void {
        if (socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(message));
        }
    }

    /**
     * Checks whether a changed path overlaps a subscription path.
     * Parent and descendant paths both match so subscribers receive changes
     * affecting the value they observe.
     * @param subscriptionKey Path being observed.
     * @param changedKey Path that changed.
     * @returns Whether the paths are equal or one is an ancestor of the other.
     */
    #matches(subscriptionKey: string, changedKey: string): boolean {
        const subscribed = this.#normalizeKey(subscriptionKey);
        const changed = this.#normalizeKey(changedKey);
        if (subscribed === "" || changed === "") {
            return subscribed === "" || changed === "";
        }
        return changed === subscribed
            || changed.startsWith(`${subscribed}.`)
            || subscribed.startsWith(`${changed}.`);
    }

    /**
     * Refreshes subscriptions whose paths overlap a changed path.
     * Root subscription values have the protected section redacted.
     * @param changedKey Path that was written or removed.
     * @returns Resolves after matching subscriptions have been notified.
     */
    async #notifySubscribers(changedKey: string): Promise<void> {
        for (const [socket, subscriptions] of this.#subscriptions) {
            for (const [subscriptionId, subscribedKey] of subscriptions) {
                if (!this.#matches(subscribedKey, changedKey)) continue;
                const value = this.#isRootKey(subscribedKey)
                    ? this.#redactSecurity(await this.#storage.getItem(subscribedKey))
                    : await this.#storage.getItem(subscribedKey);
                this.#send(socket, {
                    type: "value",
                    event: "update",
                    id: subscriptionId,
                    key: this.#normalizeKey(subscribedKey),
                    path: `/${this.#normalizeKey(subscribedKey).replace(/\./g, "/")}`,
                    value,
                });
            }
        }
    }

    /**
     * Registers a WebSocket connection to receive database requests.
     * Each connection maintains its own authentication state and subscriptions.
     * @param socket WebSocket accepted by the HTTP server.
     * @param request HTTP upgrade request associated with the WebSocket.
     * @returns Resolves after the socket handlers are registered.
     */
    async incomingMessage(socket: WebSocket, request: http.IncomingMessage) {
        void request;
        const subscriptions = new Map<string, string>();
        this.#subscriptions.set(socket, subscriptions);

        socket.on("message", (raw: Buffer | ArrayBuffer | Buffer[]) => {
            void this.#handleSocketMessage(socket, subscriptions, raw);
        });
        socket.on("close", () => {
            this.#subscriptions.delete(socket);
            this.#authenticatedUsers.delete(socket);
        });
        socket.on("error", () => {
            this.#subscriptions.delete(socket);
            this.#authenticatedUsers.delete(socket);
        });
    }

    /**
     * Parses and dispatches one client request.
     * @remarks
     * Supported actions and aliases:
     * - `login`: authenticates with `username` and `password`.
     * - `changePassword`: changes the authenticated user's password using
     *   `currentPassword` and `newPassword`.
     * - `createUser`: creates a user with `username`, `password`, and optional
     *   `admin`; requires an authenticated admin.
     * - `logout`: clears this connection's authentication and subscriptions.
     * - `subscribe`, `register`, `on`, `listen`, `watch`: subscribes to a key;
     *   requires authentication.
     * - `unsubscribe`, `unregister`, `off`, `unwatch`: removes a subscription.
     * - `get`, `read`, `value`: reads a key; requires authentication.
     * - `set`, `write`, `put`, `update`: writes a key; requires authentication,
     *   and replacing the root requires an admin.
     * - `remove`, `delete`, `clear`: removes a key; requires authentication,
     *   and clearing the root requires an admin.
     *
     * Every action is case-insensitive. The protected `#security` section
     * cannot be accessed by these data actions. Responses are sent on the
     * socket as acknowledgements, values, or errors.
     * @param socket WebSocket that sent the request.
     * @param subscriptions Subscriptions associated with this connection.
     * @param raw Raw WebSocket message payload.
     */
    async #handleSocketMessage(
        socket: WebSocket,
        subscriptions: Map<string, string>,
        raw: Buffer | ArrayBuffer | Buffer[]
    ): Promise<void> {
        let message: DataMessage;
        try {
            const text = typeof raw === "string"
                ? raw
                : Buffer.isBuffer(raw)
                    ? raw.toString("utf8")
                    : Array.isArray(raw)
                        ? Buffer.concat(raw).toString("utf8")
                        : Buffer.from(raw).toString("utf8");
            message = JSON.parse(text) as DataMessage;
        } catch {
            this.#send(socket, { type: "error", error: "Invalid JSON message" });
            return;
        }

        const action = (
            message.action ?? message.type ?? message.event ?? message.operation ?? ""
        ).toLowerCase();
        const key = this.#normalizeKey(message.key ?? message.path ?? "");
        const subscriptionId = message.id ?? key;

        try {
            if (action === "login") {
                this.#authenticatedUsers.delete(socket);
                subscriptions.clear();
                if (typeof message.username !== "string" || !message.username
                    || typeof message.password !== "string") {
                    throw new Error("Username and password are required");
                }
                if (!this.#storage.authenticate) {
                    throw new Error("Authentication is not supported by configured storage");
                }
                const user = await this.#storage.authenticate(message.username, message.password);
                if (!user) throw new Error("Invalid username or password");
                this.#authenticatedUsers.set(socket, user);
                this.#send(socket, {
                    type: "ack",
                    action: "login",
                    id: subscriptionId,
                    value: user,
                });
            } else if (action === "changepassword") {
                const user = this.#requireAuthenticated(socket);
                if (typeof message.currentPassword !== "string"
                    || typeof message.newPassword !== "string"
                    || !message.newPassword) {
                    throw new Error("Current password and a non-empty new password are required");
                }
                if (!this.#storage.changePassword) {
                    throw new Error("Password changes are not supported by configured storage");
                }
                const changed = await this.#storage.changePassword(
                    user.username,
                    message.currentPassword,
                    message.newPassword
                );
                if (!changed) throw new Error("Current password is incorrect");
                this.#send(socket, {
                    type: "ack",
                    action: "changePassword",
                    id: subscriptionId,
                    value: true,
                });
            } else if (action === "createuser") {
                const user = this.#requireAuthenticated(socket);
                if (!user.admin) throw new Error("Only admins may create users");
                if (typeof message.username !== "string" || !message.username.trim()
                    || typeof message.password !== "string" || !message.password
                    || (message.admin !== undefined && typeof message.admin !== "boolean")) {
                    throw new Error("Username and non-empty password are required");
                }
                if (!this.#storage.createUser) {
                    throw new Error("User creation is not supported by configured storage");
                }
                const createdUser = await this.#storage.createUser(
                    message.username,
                    message.password,
                    message.admin ?? false
                );
                if (!createdUser) throw new Error("Username already exists");
                this.#send(socket, {
                    type: "ack",
                    action: "createUser",
                    id: subscriptionId,
                    value: createdUser,
                });
            } else if (action === "logout") {
                this.#authenticatedUsers.delete(socket);
                subscriptions.clear();
                this.#send(socket, { type: "ack", action: "logout", id: subscriptionId });
            } else if (["subscribe", "register", "on", "listen", "watch"].includes(action)) {
                this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key)) throw this.#protectedKeyError();
                subscriptions.set(subscriptionId, key);
                this.#send(socket, {
                    type: "value",
                    event: "subscribe",
                    id: subscriptionId,
                    key,
                    path: `/${key.replace(/\./g, "/")}`,
                    value: this.#isRootKey(key)
                        ? this.#redactSecurity(await this.#storage.getItem(key))
                        : await this.#storage.getItem(key),
                });
            } else if (["unsubscribe", "unregister", "off", "unwatch"].includes(action)) {
                subscriptions.delete(subscriptionId);
                this.#send(socket, { type: "ack", action: "unsubscribe", id: subscriptionId, key });
            } else if (["get", "read", "value"].includes(action)) {
                this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key)) throw this.#protectedKeyError();
                this.#send(socket, {
                    type: "value",
                    event: "value",
                    id: subscriptionId,
                    key,
                    path: `/${key.replace(/\./g, "/")}`,
                    value: this.#isRootKey(key)
                        ? this.#redactSecurity(await this.#storage.getItem(key))
                        : await this.#storage.getItem(key),
                });
            } else if (["set", "write", "put", "update"].includes(action)) {
                const user = this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key)) throw this.#protectedKeyError();
                if (this.#isRootKey(key) && !user.admin) {
                    throw new Error("Only admins may replace the root data");
                }
                await this.#storage.setItem(key, message.value as DataType);
                await this.#notifySubscribers(key);
                this.#send(socket, { type: "ack", action: "set", id: subscriptionId, key, value: message.value });
            } else if (["remove", "delete", "clear"].includes(action)) {
                const user = this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key)) throw this.#protectedKeyError();
                if (this.#isRootKey(key) && !user.admin) {
                    throw new Error("Only admins may clear the root data");
                }
                await this.#storage.removeItem(key);
                await this.#notifySubscribers(key);
                this.#send(socket, { type: "ack", action: "remove", id: subscriptionId, key });
            } else {
                this.#send(socket, {
                    type: "error",
                    error: `Unknown action: ${action || "(missing)"}`,
                });
            }
        } catch (error) {
            this.#send(socket, {
                type: "error",
                error: error instanceof Error ? error.message : "Database operation failed",
                action,
                key,
                id: subscriptionId,
            });
        }
    }

    /**
     * Closes all connected WebSockets and clears their authentication state.
     * @returns Resolves after connected sockets have been asked to close.
     */
    async shutdown() {
        for (const socket of this.#subscriptions.keys()) {
            socket.close();
        }
        this.#subscriptions.clear();
        this.#authenticatedUsers.clear();
    }
}