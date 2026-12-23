import express from "express";
import path from "node:path";
export class BaseJumper {
    #localPath;
    #router;
    #storage;
    #subscriptions = new Map();
    #authenticatedUsers = new Map();
    #protectedSection = "#security";
    constructor(localPath, storage) {
        this.#localPath = localPath;
        this.#router = express.Router();
        this.#storage = storage;
        this.#router.use(express.static(path.join(this.#localPath, "public")));
    }
    get router() {
        return this.#router;
    }
    #normalizeKey(key) {
        if (!key || key === "/")
            return "";
        return key.trim()
            .replace(/^\//, "")
            .replace(/\//g, ".")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/^\.+/, "");
    }
    #isProtectedKey(key) {
        const normalized = this.#normalizeKey(key);
        return normalized === this.#protectedSection
            || normalized.startsWith(`${this.#protectedSection}.`);
    }
    #isRootKey(key) {
        return this.#normalizeKey(key) === "";
    }
    #protectedKeyError() {
        return new Error(`Access to protected "${this.#protectedSection}" section is forbidden`);
    }
    #requireAuthenticated(socket) {
        const user = this.#authenticatedUsers.get(socket);
        if (!user)
            throw new Error("Login required");
        return user;
    }
    #redactSecurity(value) {
        if (typeof value !== "object" || value === null || Array.isArray(value))
            return value;
        const redacted = { ...value };
        delete redacted[this.#protectedSection];
        return redacted;
    }
    #send(socket, message) {
        if (socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(message));
        }
    }
    #matches(subscriptionKey, changedKey) {
        const subscribed = this.#normalizeKey(subscriptionKey);
        const changed = this.#normalizeKey(changedKey);
        if (subscribed === "" || changed === "") {
            return subscribed === "" || changed === "";
        }
        return changed === subscribed
            || changed.startsWith(`${subscribed}.`)
            || subscribed.startsWith(`${changed}.`);
    }
    async #notifySubscribers(changedKey) {
        for (const [socket, subscriptions] of this.#subscriptions) {
            for (const [subscriptionId, subscribedKey] of subscriptions) {
                if (!this.#matches(subscribedKey, changedKey))
                    continue;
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
    async incomingMessage(socket, request) {
        void request;
        const subscriptions = new Map();
        this.#subscriptions.set(socket, subscriptions);
        socket.on("message", (raw) => {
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
    async #handleSocketMessage(socket, subscriptions, raw) {
        let message;
        try {
            const text = typeof raw === "string"
                ? raw
                : Buffer.isBuffer(raw)
                    ? raw.toString("utf8")
                    : Array.isArray(raw)
                        ? Buffer.concat(raw).toString("utf8")
                        : Buffer.from(raw).toString("utf8");
            message = JSON.parse(text);
        }
        catch {
            this.#send(socket, { type: "error", error: "Invalid JSON message" });
            return;
        }
        const action = (message.action ?? message.type ?? message.event ?? message.operation ?? "").toLowerCase();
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
                if (!user)
                    throw new Error("Invalid username or password");
                this.#authenticatedUsers.set(socket, user);
                this.#send(socket, {
                    type: "ack",
                    action: "login",
                    id: subscriptionId,
                    value: user,
                });
            }
            else if (action === "changepassword") {
                const user = this.#requireAuthenticated(socket);
                if (typeof message.currentPassword !== "string"
                    || typeof message.newPassword !== "string"
                    || !message.newPassword) {
                    throw new Error("Current password and a non-empty new password are required");
                }
                if (!this.#storage.changePassword) {
                    throw new Error("Password changes are not supported by configured storage");
                }
                const changed = await this.#storage.changePassword(user.username, message.currentPassword, message.newPassword);
                if (!changed)
                    throw new Error("Current password is incorrect");
                this.#send(socket, {
                    type: "ack",
                    action: "changePassword",
                    id: subscriptionId,
                    value: true,
                });
            }
            else if (action === "createuser") {
                const user = this.#requireAuthenticated(socket);
                if (!user.admin)
                    throw new Error("Only admins may create users");
                if (typeof message.username !== "string" || !message.username.trim()
                    || typeof message.password !== "string" || !message.password
                    || (message.admin !== undefined && typeof message.admin !== "boolean")) {
                    throw new Error("Username and non-empty password are required");
                }
                if (!this.#storage.createUser) {
                    throw new Error("User creation is not supported by configured storage");
                }
                const createdUser = await this.#storage.createUser(message.username, message.password, message.admin ?? false);
                if (!createdUser)
                    throw new Error("Username already exists");
                this.#send(socket, {
                    type: "ack",
                    action: "createUser",
                    id: subscriptionId,
                    value: createdUser,
                });
            }
            else if (action === "logout") {
                this.#authenticatedUsers.delete(socket);
                subscriptions.clear();
                this.#send(socket, { type: "ack", action: "logout", id: subscriptionId });
            }
            else if (["subscribe", "register", "on", "listen", "watch"].includes(action)) {
                this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key))
                    throw this.#protectedKeyError();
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
            }
            else if (["unsubscribe", "unregister", "off", "unwatch"].includes(action)) {
                subscriptions.delete(subscriptionId);
                this.#send(socket, { type: "ack", action: "unsubscribe", id: subscriptionId, key });
            }
            else if (["get", "read", "value"].includes(action)) {
                this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key))
                    throw this.#protectedKeyError();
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
            }
            else if (["set", "write", "put", "update"].includes(action)) {
                const user = this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key))
                    throw this.#protectedKeyError();
                if (this.#isRootKey(key) && !user.admin) {
                    throw new Error("Only admins may replace the root data");
                }
                await this.#storage.setItem(key, message.value);
                await this.#notifySubscribers(key);
                this.#send(socket, { type: "ack", action: "set", id: subscriptionId, key, value: message.value });
            }
            else if (["remove", "delete", "clear"].includes(action)) {
                const user = this.#requireAuthenticated(socket);
                if (this.#isProtectedKey(key))
                    throw this.#protectedKeyError();
                if (this.#isRootKey(key) && !user.admin) {
                    throw new Error("Only admins may clear the root data");
                }
                await this.#storage.removeItem(key);
                await this.#notifySubscribers(key);
                this.#send(socket, { type: "ack", action: "remove", id: subscriptionId, key });
            }
            else {
                this.#send(socket, {
                    type: "error",
                    error: `Unknown action: ${action || "(missing)"}`,
                });
            }
        }
        catch (error) {
            this.#send(socket, {
                type: "error",
                error: error instanceof Error ? error.message : "Database operation failed",
                action,
                key,
                id: subscriptionId,
            });
        }
    }
    async shutdown() {
        for (const socket of this.#subscriptions.keys()) {
            socket.close();
        }
        this.#subscriptions.clear();
        this.#authenticatedUsers.clear();
    }
}
//# sourceMappingURL=basejumper.js.map