import type http from "node:http";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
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
    path?: string | string[];
    paths?: string[];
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

    private static isObject(value: unknown): value is Record<string, DataType> {
        return typeof value === "object" && value !== null && !Array.isArray(value);
    }

    private static derivePasswordHash(password: string, salt: string): Promise<Buffer> {
        return new Promise((resolve, reject) => {
            scrypt(password, Buffer.from(salt, "hex"), 64, (error, key) => {
                if (error) reject(error);
                else resolve(key);
            });
        });
    }

    private async securityRoot(): Promise<Record<string, DataType>> {
        const root = await this.#storage.getItem(this.#protectedSection);
        if (!BaseJumper.isObject(root)) return {};
        return root;
    }

    private async authenticateUser(username: string, password: string): Promise<AuthenticatedUser | null> {
        const security = await this.securityRoot();
        if (!BaseJumper.isObject(security) || !Array.isArray(security.users)) return null;
        const user = security.users.find(candidate =>
            BaseJumper.isObject(candidate) && candidate.username === username
        );
        if (!BaseJumper.isObject(user)
            || typeof user.salt !== "string"
            || typeof user.passwordHash !== "string"
            || !/^(?:[\da-f]{2}){16,}$/i.test(user.salt)
            || !/^[\da-f]{128}$/i.test(user.passwordHash)) return null;
        const actual = await BaseJumper.derivePasswordHash(password, user.salt);
        const expected = Buffer.from(user.passwordHash, "hex");
        if (!timingSafeEqual(actual, expected)) return null;
        return { username, admin: user.admin === true };
    }

    private async changeUserPassword(
        username: string,
        currentPassword: string,
        newPassword: string
    ): Promise<boolean> {
        const security = await this.securityRoot();
        if (!BaseJumper.isObject(security) || !Array.isArray(security.users)) return false;
        const user = security.users.find(candidate =>
            BaseJumper.isObject(candidate) && candidate.username === username
        );
        if (!BaseJumper.isObject(user)
            || typeof user.salt !== "string"
            || typeof user.passwordHash !== "string") return false;
        const actual = await BaseJumper.derivePasswordHash(currentPassword, user.salt);
        if (!timingSafeEqual(actual, Buffer.from(user.passwordHash, "hex"))) return false;
        const salt = randomBytes(16).toString("hex");
        user.salt = salt;
        user.passwordHash = (await BaseJumper.derivePasswordHash(newPassword, salt)).toString("hex");
        await this.#storage.setItem(this.#protectedSection, security);
        return true;
    }

    private async createUser(
        username: string,
        password: string,
        admin = false
    ): Promise<AuthenticatedUser | null> {
        const normalizedUsername = username.trim();
        if (!normalizedUsername || !password) throw new Error("Username and non-empty password are required");
        let security = await this.securityRoot();
        if (security === undefined) security = {};
        if (!BaseJumper.isObject(security)) throw new Error("Security section is invalid");
        let users = security.users;
        if (users === undefined) users = [];
        if (!Array.isArray(users)) throw new Error("Security users list is invalid");
        if (users.some(candidate => BaseJumper.isObject(candidate) && candidate.username === normalizedUsername)) {
            return null;
        }
        const salt = randomBytes(16).toString("hex");
        const passwordHash = (await BaseJumper.derivePasswordHash(password, salt)).toString("hex");
        users.push({ username: normalizedUsername, salt, passwordHash, admin });
        security.users = users;
        await this.#storage.setItem(this.#protectedSection, security);
        return { username: normalizedUsername, admin };
    }

    static async createUser(
        storage: DataStorage,
        username: string,
        password: string,
        admin = false
    ): Promise<AuthenticatedUser | null> {
        const baseJumper = new BaseJumper(".", storage);
        return baseJumper.createUser(username, password, admin);
    }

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
        const rawKey = message.key ?? (typeof message.path === "string" ? message.path : "");
        const key = this.#normalizeKey(rawKey);
        const subscriptionId = message.id ?? key;
console.log(`Received action "${action}" for key "${key}" with subscription ID "${subscriptionId}"`);
        try {
            if (action === "login") {
                this.#authenticatedUsers.delete(socket);
                subscriptions.clear();
                if (typeof message.username !== "string" || !message.username
                    || typeof message.password !== "string") {
                    throw new Error("Username and password are required");
                }
                const user = await this.authenticateUser(message.username, message.password);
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
                const changed = await this.changeUserPassword(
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
                const createdUser = await this.createUser(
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
                console.log(`Reading value for key "${key}" with subscription ID "${subscriptionId}"`);
                const value = this.#isRootKey(key)
                    ? this.#redactSecurity(await this.#storage.getItem(key))
                    : await this.#storage.getItem(key);
                console.log(`Read value for key "${key}":`, value);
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
                if (this.#isRootKey(key)) {
                    const current = await this.#storage.getItem("");
                    const security = BaseJumper.isObject(current)
                        ? current[this.#protectedSection]
                        : undefined;
                    const replacement = BaseJumper.isObject(message.value)
                        ? message.value
                        : {};
                    if (security !== undefined) replacement[this.#protectedSection] = security;
                    await this.#storage.setItem("", replacement);
                } else {
                    await this.#storage.setItem(key, message.value as DataType);
                }
                await this.#notifySubscribers(key);
                this.#send(socket, { type: "ack", action: "set", id: subscriptionId, key, value: message.value });
            } else if (["remove", "delete", "clear"].includes(action)) {
                const user = this.#requireAuthenticated(socket);
                const bulkPaths = message.paths
                    ?? (Array.isArray(message.path) ? message.path : undefined);
                if (bulkPaths !== undefined) {
                    if (!Array.isArray(bulkPaths)
                        || bulkPaths.some(bulkPath => typeof bulkPath !== "string")) {
                        throw new Error("Paths must be a list of strings");
                    }
                    const deleteKeys = [...new Set(bulkPaths.map(bulkPath =>
                        this.#normalizeKey(bulkPath)
                    ))];
                    for (const deleteKey of deleteKeys) {
                        if (this.#isProtectedKey(deleteKey)) throw this.#protectedKeyError();
                        if (this.#isRootKey(deleteKey) && !user.admin) {
                            throw new Error("Only admins may clear the root data");
                        }
                    }
                    if (deleteKeys.some(deleteKey => this.#isRootKey(deleteKey))) {
                        const current = await this.#storage.getItem("");
                        const security = BaseJumper.isObject(current)
                            ? current[this.#protectedSection]
                            : undefined;
                        await this.#storage.setItem("", security === undefined
                            ? {}
                            : { [this.#protectedSection]: security });
                        const remaining = deleteKeys.filter(deleteKey =>
                            !this.#isRootKey(deleteKey));
                        if (remaining.length > 0) {
                            if (this.#storage.removeItems) await this.#storage.removeItems(remaining);
                            else for (const deleteKey of remaining) await this.#storage.removeItem(deleteKey);
                        }
                    } else if (this.#storage.removeItems) {
                        await this.#storage.removeItems(deleteKeys);
                    } else {
                        for (const deleteKey of deleteKeys) await this.#storage.removeItem(deleteKey);
                    }
                    for (const deleteKey of deleteKeys) await this.#notifySubscribers(deleteKey);
                    this.#send(socket, {
                        type: "ack",
                        action: "remove",
                        id: subscriptionId,
                        paths: deleteKeys,
                    });
                    return;
                }
                if (this.#isProtectedKey(key)) throw this.#protectedKeyError();
                if (this.#isRootKey(key) && !user.admin) {
                    throw new Error("Only admins may clear the root data");
                }
                if (this.#isRootKey(key)) {
                    const current = await this.#storage.getItem("");
                    const security = BaseJumper.isObject(current)
                        ? current[this.#protectedSection]
                        : undefined;
                    await this.#storage.setItem("", security === undefined
                        ? {}
                        : { [this.#protectedSection]: security });
                } else {
                    await this.#storage.removeItem(key);
                }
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