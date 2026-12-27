import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
export class FileStorage {
    storagePath;
    writeQueue = Promise.resolve();
    protectedSection = "#security";
    constructor(storagePath) {
        this.storagePath = storagePath;
    }
    normalizeKey(key) {
        const normalized = key.trim()
            .replace(/^\//, "")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/[./]+/g, "/");
        return normalized ? normalized.split("/").filter(Boolean) : [];
    }
    isObject(value) {
        return typeof value === "object" && value !== null && !Array.isArray(value);
    }
    ensureProtectedSection(value) {
        if (this.isObject(value)) {
            if (!Object.prototype.hasOwnProperty.call(value, this.protectedSection)) {
                value[this.protectedSection] = {};
            }
            return value;
        }
        return { [this.protectedSection]: {} };
    }
    redactProtectedSection(value) {
        if (!this.isObject(value))
            return value;
        const redacted = { ...value };
        delete redacted[this.protectedSection];
        return redacted;
    }
    isProtectedKey(segments) {
        return segments.length > 0 && segments[0] === this.protectedSection;
    }
    protectedKeyError() {
        return new Error(`Access to protected "${this.protectedSection}" section is forbidden`);
    }
    derivePasswordHash(password, salt) {
        return new Promise((resolve, reject) => {
            scrypt(password, Buffer.from(salt, "hex"), 64, (error, key) => {
                if (error)
                    reject(error);
                else
                    resolve(key);
            });
        });
    }
    safeSegment(segment) {
        return segment !== "__proto__" && segment !== "prototype" && segment !== "constructor";
    }
    async read() {
        try {
            return JSON.parse(await fs.readFile(this.storagePath, "utf8"));
        }
        catch (error) {
            if (error.code === "ENOENT")
                return {};
            throw error;
        }
    }
    async write(value) {
        await fs.mkdir(path.dirname(this.storagePath), { recursive: true });
        await fs.writeFile(this.storagePath, JSON.stringify(value, null, 2), "utf8");
    }
    async getItem(key) {
        const segments = this.normalizeKey(key);
        if (this.isProtectedKey(segments))
            return null;
        const data = await this.read();
        if (segments.length === 0)
            return this.redactProtectedSection(data);
        let current = data;
        for (const segment of segments) {
            if (!this.safeSegment(segment)
                || typeof current !== "object"
                || current === null)
                return null;
            current = current[segment];
            if (current === undefined)
                return null;
        }
        return current;
    }
    async authenticate(username, password) {
        const data = await this.read();
        if (!this.isObject(data))
            return null;
        const security = data[this.protectedSection];
        if (!this.isObject(security) || !Array.isArray(security.users))
            return null;
        const user = security.users.find(candidate => this.isObject(candidate) && candidate.username === username);
        if (!this.isObject(user)
            || typeof user.salt !== "string"
            || typeof user.passwordHash !== "string"
            || !/^(?:[\da-f]{2}){16,}$/i.test(user.salt)
            || !/^[\da-f]{128}$/i.test(user.passwordHash))
            return null;
        const expectedHash = Buffer.from(user.passwordHash, "hex");
        const actualHash = await this.derivePasswordHash(password, user.salt);
        if (!timingSafeEqual(actualHash, expectedHash))
            return null;
        return {
            username,
            admin: user.admin === true,
        };
    }
    async changePassword(username, currentPassword, newPassword) {
        const operation = this.writeQueue.then(async () => {
            const data = await this.read();
            if (!this.isObject(data))
                return false;
            const security = data[this.protectedSection];
            if (!this.isObject(security) || !Array.isArray(security.users))
                return false;
            const user = security.users.find(candidate => this.isObject(candidate) && candidate.username === username);
            if (!this.isObject(user)
                || typeof user.salt !== "string"
                || typeof user.passwordHash !== "string"
                || !/^(?:[\da-f]{2}){16,}$/i.test(user.salt)
                || !/^[\da-f]{128}$/i.test(user.passwordHash))
                return false;
            const expectedHash = Buffer.from(user.passwordHash, "hex");
            const actualHash = await this.derivePasswordHash(currentPassword, user.salt);
            if (!timingSafeEqual(actualHash, expectedHash))
                return false;
            const salt = randomBytes(16).toString("hex");
            user.salt = salt;
            user.passwordHash = (await this.derivePasswordHash(newPassword, salt)).toString("hex");
            await this.write(data);
            return true;
        });
        this.writeQueue = operation.then(() => undefined);
        return operation;
    }
    async createUser(username, password, admin = false) {
        const normalizedUsername = username.trim();
        if (!normalizedUsername || !password) {
            throw new Error("Username and non-empty password are required");
        }
        const operation = this.writeQueue.then(async () => {
            const root = this.ensureProtectedSection(await this.read());
            let security = root[this.protectedSection];
            if (security === undefined) {
                security = {};
                root[this.protectedSection] = security;
            }
            if (!this.isObject(security)) {
                throw new Error("Security section is invalid");
            }
            let users = security.users;
            if (users === undefined) {
                users = [];
                security.users = users;
            }
            if (!Array.isArray(users)) {
                throw new Error("Security users list is invalid");
            }
            if (users.some(user => this.isObject(user) && user.username === normalizedUsername)) {
                return null;
            }
            const salt = randomBytes(16).toString("hex");
            const passwordHash = (await this.derivePasswordHash(password, salt)).toString("hex");
            const newUser = { username: normalizedUsername, salt, passwordHash, admin };
            users.push(newUser);
            await this.write(root);
            return { username: normalizedUsername, admin };
        });
        this.writeQueue = operation.then(() => undefined);
        return operation;
    }
    async setItem(key, value) {
        const segments = this.normalizeKey(key);
        if (segments.length === 0) {
            const operation = this.writeQueue.then(async () => {
                const current = await this.read();
                const currentRoot = this.ensureProtectedSection(current);
                const protectedSection = currentRoot[this.protectedSection];
                const root = this.isObject(value) ? value : {};
                root[this.protectedSection] = protectedSection;
                await this.write(root);
            });
            this.writeQueue = operation;
            await operation;
            return;
        }
        if (this.isProtectedKey(segments)) {
            throw this.protectedKeyError();
        }
        if (segments.some(segment => !this.safeSegment(segment))) {
            throw new Error("Invalid data path");
        }
        const operation = this.writeQueue.then(async () => {
            const data = await this.read();
            const root = this.ensureProtectedSection(data);
            let current = root;
            for (let index = 0; index < segments.length - 1; index++) {
                const segment = segments[index];
                const nextSegment = segments[index + 1];
                const existing = current[segment];
                if (typeof existing !== "object" || existing === null) {
                    current[segment] =
                        /^\d+$/.test(nextSegment) ? [] : {};
                }
                current = current[segment];
            }
            const last = segments[segments.length - 1];
            current[last] = value;
            await this.write(root);
        });
        this.writeQueue = operation;
        await operation;
    }
    async removeItem(key) {
        const segments = this.normalizeKey(key);
        if (segments.length === 0) {
            const operation = this.writeQueue.then(async () => {
                const current = await this.read();
                const currentRoot = this.ensureProtectedSection(current);
                await this.write({
                    [this.protectedSection]: currentRoot[this.protectedSection],
                });
            });
            this.writeQueue = operation;
            await operation;
            return;
        }
        if (this.isProtectedKey(segments)) {
            throw this.protectedKeyError();
        }
        if (segments.some(segment => !this.safeSegment(segment))) {
            throw new Error("Invalid data path");
        }
        const operation = this.writeQueue.then(async () => {
            const data = await this.read();
            const root = this.ensureProtectedSection(data);
            let current = root;
            for (let index = 0; index < segments.length - 1; index++) {
                if (typeof current !== "object" || current === null)
                    return;
                current = current[segments[index]];
            }
            if (typeof current !== "object" || current === null)
                return;
            const last = segments[segments.length - 1];
            if (Array.isArray(current) && /^\d+$/.test(last)) {
                current.splice(Number(last), 1);
            }
            else {
                delete current[last];
            }
            await this.write(root);
        });
        this.writeQueue = operation;
        await operation;
    }
    close() { }
}
//# sourceMappingURL=filestorage.js.map