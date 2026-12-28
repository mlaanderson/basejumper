import WebSocket from "ws";
import { randomUUID } from "node:crypto";
import type { AuthenticatedUser, DataType } from "./storage/storage.d.ts";

type PendingRequest = {
    resolve: (value: unknown) => void;
    reject: (reason: Error) => void;
};

type ServerMessage = {
    type?: string;
    event?: string;
    id?: string;
    key?: string;
    value?: unknown;
    error?: string;
};

export type Subscription = {
    id: string;
    unsubscribe: () => Promise<unknown>;
};

/**
 * Node.js WebSocket client for the BaseJumper database service.
 */
class BaseJumperClient {
    readonly url: string;
    #socket: WebSocket | null = null;
    #connection: Promise<this> | null = null;
    #subscriptions = new Map<string, (value: unknown) => void>();
    #pending = new Map<string, PendingRequest>();
    #queue: string[] = [];
    #listeners = new Map<string, Set<(detail: unknown) => void>>();

    constructor(url = "ws://localhost") {
        this.url = url;
    }

    #normalizeKey(key = ""): string {
        if (!key || key === "/") return "";
        return String(key).trim()
            .replace(/^\//, "")
            .replace(/\//g, ".")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/^\.+/, "");
    }

    /**
     * Opens the WebSocket connection.
     */
    connect(): Promise<this> {
        if (this.#socket?.readyState === WebSocket.OPEN) {
            return Promise.resolve(this);
        }
        if (this.#connection) return this.#connection;

        this.#connection = new Promise<this>((resolve, reject) => {
            const socket = new WebSocket(this.url);
            this.#socket = socket;

            socket.once("open", () => {
                this.#connection = null;
                for (const queued of this.#queue.splice(0)) socket.send(queued);
                resolve(this);
            });

            socket.once("error", error => {
                this.#connection = null;
                reject(error);
            });

            socket.on("message", data => {
                let message: ServerMessage;
                try {
                    message = JSON.parse(data.toString()) as ServerMessage;
                } catch {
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
                } else if (message.type === "ack" && message.id) {
                    const pending = this.#pending.get(message.id);
                    if (pending) {
                        this.#pending.delete(message.id);
                        pending.resolve(message.value);
                    }
                }
            });

            socket.on("close", () => {
                if (this.#socket === socket) this.#socket = null;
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
    addEventListener(name: "error", callback: (detail: unknown) => void): this {
        const listeners = this.#listeners.get(name) ?? new Set();
        listeners.add(callback);
        this.#listeners.set(name, listeners);
        return this;
    }

    private dispatchEvent(name: string, detail: unknown): void {
        for (const listener of this.#listeners.get(name) ?? []) {
            listener(detail);
        }
    }

    /**
     * Closes the WebSocket connection.
     */
    close(): void {
        const socket = this.#socket;
        this.#socket = null;
        this.#connection = null;
        for (const pending of this.#pending.values()) {
            pending.reject(new Error("BaseJumper WebSocket connection closed"));
        }
        this.#pending.clear();
        socket?.close();
    }

    #send(message: Record<string, unknown>, awaitResponse = true): Promise<unknown> {
        const id = typeof message.id === "string" ? message.id : randomUUID();
        message.id = id;

        return new Promise((resolve, reject) => {
            if (awaitResponse) this.#pending.set(id, { resolve, reject });

            const encoded = JSON.stringify(message);
            if (this.#socket?.readyState === WebSocket.OPEN) {
                this.#socket.send(encoded);
            } else if (this.#socket?.readyState === WebSocket.CONNECTING) {
                this.#queue.push(encoded);
            } else {
                void this.connect().then(() => this.#socket?.send(encoded)).catch(error => {
                    this.#pending.delete(id);
                    reject(error instanceof Error ? error : new Error(String(error)));
                });
                if (!awaitResponse) resolve(undefined);
            }
        });
    }

    get(key: string): Promise<unknown> {
        return this.#send({ action: "get", key: this.#normalizeKey(key) });
    }

    async login(username: string, password: string): Promise<AuthenticatedUser> {
        try {
            return await this.#send({ action: "login", username, password }) as AuthenticatedUser;
        } finally {
            this.#subscriptions.clear();
        }
    }

    async logout(): Promise<unknown> {
        const result = await this.#send({ action: "logout" });
        this.#subscriptions.clear();
        return result;
    }

    changePassword(currentPassword: string, newPassword: string): Promise<boolean> {
        return this.#send({
            action: "changePassword",
            currentPassword,
            newPassword,
        }) as Promise<boolean>;
    }

    createUser(username: string, password: string, admin = false): Promise<AuthenticatedUser> {
        return this.#send({
            action: "createUser",
            username,
            password,
            admin,
        }) as Promise<AuthenticatedUser>;
    }

    set(key: string, value: DataType): Promise<unknown> {
        return this.#send({
            action: "set",
            key: this.#normalizeKey(key),
            value,
        });
    }

    remove(key: string): Promise<unknown> {
        return this.#send({
            action: "remove",
            key: this.#normalizeKey(key),
        });
    }

    subscribe(key: string, callback: (value: unknown) => void): Subscription {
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

    unsubscribe(id: string, key = ""): Promise<unknown> {
        this.#subscriptions.delete(id);
        return this.#send({
            action: "unsubscribe",
            id,
            key: this.#normalizeKey(key),
        });
    }
}

export { BaseJumperClient };
