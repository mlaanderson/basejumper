import WebSocket from "ws";
import { randomUUID } from "node:crypto";
/**
 * Node.js WebSocket client for the BaseJumper database service.
 */
class BaseJumperClient {
    url;
    #socket = null;
    #connection = null;
    #subscriptions = new Map();
    #pending = new Map();
    #queue = [];
    #listeners = new Map();
    constructor(url = "ws://localhost") {
        this.url = url;
    }
    #normalizeKey(key = "") {
        if (!key || key === "/")
            return "";
        return String(key).trim()
            .replace(/^\//, "")
            .replace(/\//g, ".")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/^\.+/, "");
    }
    /**
     * Opens the WebSocket connection.
     */
    connect() {
        if (this.#socket?.readyState === WebSocket.OPEN) {
            return Promise.resolve(this);
        }
        if (this.#connection)
            return this.#connection;
        this.#connection = new Promise((resolve, reject) => {
            const socket = new WebSocket(this.url);
            this.#socket = socket;
            socket.once("open", () => {
                this.#connection = null;
                for (const queued of this.#queue.splice(0))
                    socket.send(queued);
                resolve(this);
            });
            socket.once("error", error => {
                this.#connection = null;
                reject(error);
            });
            socket.on("message", data => {
                let message;
                try {
                    message = JSON.parse(data.toString());
                }
                catch {
                    return;
                }
                if (message.type === "error") {
                    if (message.id && this.#pending.has(message.id)) {
                        const pending = this.#pending.get(message.id);
                        this.#pending.delete(message.id);
                        pending?.reject(new Error(message.error ?? "Database operation failed"));
                    }
                    this.dispatchEvent("error", message);
                    return;
                }
                if (message.type === "value" && message.id) {
                    this.#subscriptions.get(message.id)?.(message.value);
                    const pending = this.#pending.get(message.id);
                    if (pending) {
                        this.#pending.delete(message.id);
                        pending.resolve(message.value);
                    }
                }
                else if (message.type === "ack" && message.id) {
                    const pending = this.#pending.get(message.id);
                    if (pending) {
                        this.#pending.delete(message.id);
                        pending.resolve(message.value);
                    }
                }
            });
            socket.on("close", () => {
                if (this.#socket === socket)
                    this.#socket = null;
                this.#connection = null;
                for (const pending of this.#pending.values()) {
                    pending.reject(new Error("BaseJumper WebSocket connection closed"));
                }
                this.#pending.clear();
            });
        });
        return this.#connection;
    }
    /**
     * Registers an event listener.
     */
    addEventListener(name, callback) {
        const listeners = this.#listeners.get(name) ?? new Set();
        listeners.add(callback);
        this.#listeners.set(name, listeners);
        return this;
    }
    dispatchEvent(name, detail) {
        for (const listener of this.#listeners.get(name) ?? []) {
            listener(detail);
        }
    }
    /**
     * Closes the WebSocket connection.
     */
    close() {
        const socket = this.#socket;
        this.#socket = null;
        this.#connection = null;
        for (const pending of this.#pending.values()) {
            pending.reject(new Error("BaseJumper WebSocket connection closed"));
        }
        this.#pending.clear();
        socket?.close();
    }
    #send(message, awaitResponse = true) {
        const id = typeof message.id === "string" ? message.id : randomUUID();
        message.id = id;
        return new Promise((resolve, reject) => {
            if (awaitResponse)
                this.#pending.set(id, { resolve, reject });
            const encoded = JSON.stringify(message);
            if (this.#socket?.readyState === WebSocket.OPEN) {
                this.#socket.send(encoded);
            }
            else if (this.#socket?.readyState === WebSocket.CONNECTING) {
                this.#queue.push(encoded);
            }
            else {
                void this.connect().then(() => this.#socket?.send(encoded)).catch(error => {
                    this.#pending.delete(id);
                    reject(error instanceof Error ? error : new Error(String(error)));
                });
                if (!awaitResponse)
                    resolve(undefined);
            }
        });
    }
    get(key) {
        return this.#send({ action: "get", key: this.#normalizeKey(key) });
    }
    async login(username, password) {
        try {
            return await this.#send({ action: "login", username, password });
        }
        finally {
            this.#subscriptions.clear();
        }
    }
    async logout() {
        const result = await this.#send({ action: "logout" });
        this.#subscriptions.clear();
        return result;
    }
    changePassword(currentPassword, newPassword) {
        return this.#send({
            action: "changePassword",
            currentPassword,
            newPassword,
        });
    }
    createUser(username, password, admin = false) {
        return this.#send({
            action: "createUser",
            username,
            password,
            admin,
        });
    }
    set(key, value) {
        return this.#send({
            action: "set",
            key: this.#normalizeKey(key),
            value,
        });
    }
    remove(key) {
        return this.#send({
            action: "remove",
            key: this.#normalizeKey(key),
        });
    }
    subscribe(key, callback) {
        if (typeof callback !== "function") {
            throw new TypeError("subscribe requires a callback");
        }
        const id = randomUUID();
        this.#subscriptions.set(id, callback);
        const normalizedKey = this.#normalizeKey(key);
        const operation = this.#send({ action: "subscribe", id, key: normalizedKey });
        operation.catch(() => this.#subscriptions.delete(id));
        return {
            id,
            unsubscribe: () => this.unsubscribe(id, normalizedKey),
        };
    }
    unsubscribe(id, key = "") {
        this.#subscriptions.delete(id);
        return this.#send({
            action: "unsubscribe",
            id,
            key: this.#normalizeKey(key),
        });
    }
}
export { BaseJumperClient };
//# sourceMappingURL=node-basejumper.js.map