/**
 * Browser WebSocket client for the BaseJumper database service.
 */
export class BaseJumperClient {
    /**
     * @param {string} [url] WebSocket URL. Defaults to the current host using
     * ws:// or wss:// according to the page protocol.
     */
    constructor(url) {
        this.url = url ?? this.#defaultUrl();
        this.socket = null;
        this.#subscriptions = new Map();
        this.#pending = new Map();
        this.#nextId = 1;
        this.#queue = [];
    }

    #subscriptions;
    #pending;
    #nextId;
    #queue;

    #defaultUrl() {
        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        return `${protocol}//${window.location.host}`;
    }

    #normalizeKey(key = "") {
        if (!key || key === "/") return "";
        return String(key).trim()
            .replace(/^\//, "")
            .replace(/\//g, ".")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/^\.+/, "");
    }

    /**
     * Opens the WebSocket connection.
     * @returns {Promise<BaseJumperClient>} Resolves with this client once connected.
     * @rejects {Error} When the WebSocket connection fails.
     */
    connect() {
        if (this.socket?.readyState === WebSocket.OPEN) {
            return Promise.resolve(this);
        }
        if (this.socket?.readyState === WebSocket.CONNECTING) {
            return new Promise((resolve, reject) => {
                this.socket.addEventListener("open", () => resolve(this), { once: true });
                this.socket.addEventListener("error", reject, { once: true });
            });
        }

        return new Promise((resolve, reject) => {
            this.socket = new WebSocket(this.url);

            this.socket.addEventListener("open", () => {
                for (const queued of this.#queue.splice(0)) this.socket.send(queued);
                resolve(this);
            }, { once: true });

            this.socket.addEventListener("message", event => {
                let message;
                try {
                    message = JSON.parse(event.data);
                } catch {
                    return;
                }

                if (message.type === "error") {
                    if (message.id && this.#pending.has(message.id)) {
                        const pending = this.#pending.get(message.id);
                        this.#pending.delete(message.id);
                        pending.reject(new Error(message.error ?? "Database operation failed"));
                    }
                    this.dispatchEvent("error", message);
                    return;
                }

                if (message.type === "value" && message.id) {
                    const subscription = this.#subscriptions.get(message.id);
                    if (subscription) subscription(message.value);

                    if (this.#pending.has(message.id)) {
                        const pending = this.#pending.get(message.id);
                        this.#pending.delete(message.id);
                        pending.resolve(message.value);
                    }
                } else if (message.type === "ack" && message.id && this.#pending.has(message.id)) {
                    const pending = this.#pending.get(message.id);
                    this.#pending.delete(message.id);
                    pending.resolve(message.value);
                }
            });

            this.socket.addEventListener("error", reject, { once: true });
            this.socket.addEventListener("close", () => {
                for (const pending of this.#pending.values()) {
                    pending.reject(new Error("BaseJumper WebSocket connection closed"));
                }
                this.#pending.clear();
            });
        });
    }

    dispatchEvent(name, detail) {
        this.dispatchTarget?.dispatchEvent(
            new CustomEvent(name, { detail })
        );
    }

    /**
     * Registers a client event listener.
     * @param {"error"} name Event name.
     * @param {(detail: object) => void} callback Listener for event details.
     * @returns {BaseJumperClient} This client.
     */
    addEventListener(name, callback) {
        if (!this.dispatchTarget) {
            this.dispatchTarget = new EventTarget();
        }
        this.dispatchTarget.addEventListener(name, event => callback(event.detail));
        return this;
    }

    /**
     * Closes the WebSocket connection.
     * @returns {void}
     */
    close() {
        this.socket?.close();
        this.socket = null;
    }

    #send(message, awaitResponse = true) {
        const id = message.id ?? String(this.#nextId++);
        message.id = id;

        return new Promise((resolve, reject) => {
            if (awaitResponse) this.#pending.set(id, { resolve, reject });

            const encoded = JSON.stringify(message);
            if (this.socket?.readyState === WebSocket.OPEN) {
                this.socket.send(encoded);
            } else if (this.socket?.readyState === WebSocket.CONNECTING) {
                this.#queue.push(encoded);
            } else {
                void this.connect().then(() => this.socket.send(encoded));
                if (!awaitResponse) resolve(undefined);
            }
        });
    }

    /**
     * Reads a value at a resolvable JSON path.
     * @param {string} key Path such as "users/alice", "users.alice", or "/users/0".
     * @returns {Promise<unknown>} The value at the path, or null if it does not exist.
     */
    get(key) {
        return this.#send({
            action: "get",
            key: this.#normalizeKey(key),
        });
    }

    /**
     * Authenticates this WebSocket connection.
     * @param {string} username User name in the protected security section.
     * @param {string} password Plain-text password sent to the server for verification.
     * @returns {Promise<{username: string, admin: boolean}>} Authenticated user.
     */
    async login(username, password) {
        try {
            return await this.#send({
                action: "login",
                username,
                password,
            });
        } finally {
            this.#subscriptions.clear();
        }
    }

    /**
     * Logs out this WebSocket connection and removes its subscriptions.
     * @returns {Promise<unknown>} Resolves after the server acknowledges logout.
     */
    async logout() {
        const result = await this.#send({ action: "logout" });
        this.#subscriptions.clear();
        return result;
    }

    /**
     * Changes the password for the authenticated user.
     * @param {string} currentPassword Current password.
     * @param {string} newPassword New non-empty password.
     * @returns {Promise<boolean>} Resolves with true after the password is changed.
     */
    changePassword(currentPassword, newPassword) {
        return this.#send({
            action: "changePassword",
            currentPassword,
            newPassword,
        });
    }

    /**
     * Creates a user. Only an authenticated admin may call this method.
     * @param {string} username New user's username.
     * @param {string} password New user's non-empty password.
     * @param {boolean} [admin=false] Whether the new user should be an admin.
     * @returns {Promise<{username: string, admin: boolean}>} Created user.
     */
    createUser(username, password, admin = false) {
        return this.#send({
            action: "createUser",
            username,
            password,
            admin,
        });
    }

    /**
     * Writes a JSON value at a path.
     * @param {string} key Path to the value.
     * @param {unknown} value JSON-compatible value.
     * @returns {Promise<unknown>} The stored value returned by the server.
     */
    set(key, value) {
        return this.#send({
            action: "set",
            key: this.#normalizeKey(key),
            value,
        });
    }

    /**
     * Removes a value at a path.
     * @param {string} key Path to remove.
     * @returns {Promise<unknown>} Resolves after the server removes the path.
     */
    remove(key) {
        return this.#send({
            action: "remove",
            key: this.#normalizeKey(key),
        });
    }

    /**
     * Subscribes to updates at a path and its descendants.
     * @param {string} key Path to observe.
     * @param {(value: unknown) => void} callback Called with the current value
     * and whenever a matching value changes.
     * @returns {{id: string, unsubscribe: () => Promise<unknown>}} Subscription
     * handle. Call unsubscribe() to stop receiving updates.
     */
    subscribe(key, callback) {
        if (typeof callback !== "function") {
            throw new TypeError("subscribe requires a callback");
        }

        const id = `sub-${this.#nextId++}`;
        this.#subscriptions.set(id, callback);
        const normalizedKey = this.#normalizeKey(key);

        const operation = this.#send({
            action: "subscribe",
            id,
            key: normalizedKey,
        });

        operation.catch(() => this.#subscriptions.delete(id));
        return {
            id,
            unsubscribe: () => this.unsubscribe(id, normalizedKey),
        };
    }

    /**
     * Stops a subscription.
     * @param {string} id Subscription ID returned by subscribe().
     * @param {string} [key=""] Original subscribed path.
     * @returns {Promise<unknown>} Resolves after the server acknowledges removal.
     */
    unsubscribe(id, key = "") {
        this.#subscriptions.delete(id);
        return this.#send({
            action: "unsubscribe",
            id,
            key: this.#normalizeKey(key),
        });
    }
}