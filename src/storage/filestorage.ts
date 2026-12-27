import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { AuthenticatedUser, DataType, DataStorage } from "./storage.d.ts";

export class FileStorage implements DataStorage {
    private readonly storagePath: string;
    private writeQueue: Promise<void> = Promise.resolve();
    private readonly protectedSection = "#security";

    constructor(storagePath: string) {
        this.storagePath = storagePath;
    }

    private normalizeKey(key: string): string[] {
        const normalized = key.trim()
            .replace(/^\//, "")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/[./]+/g, "/");
        return normalized ? normalized.split("/").filter(Boolean) : [];
    }

    private isObject(value: unknown): value is Record<string, DataType> {
        return typeof value === "object" && value !== null && !Array.isArray(value);
    }

    private ensureProtectedSection(value: DataType): Record<string, DataType> {
        if (this.isObject(value)) {
            if (!Object.prototype.hasOwnProperty.call(value, this.protectedSection)) {
                value[this.protectedSection] = {};
            }
            return value;
        }
        return { [this.protectedSection]: {} };
    }

    private redactProtectedSection(value: DataType): DataType {
        if (!this.isObject(value)) return value;
        const redacted: Record<string, DataType> = { ...value };
        delete redacted[this.protectedSection];
        return redacted;
    }

    private isProtectedKey(segments: string[]): boolean {
        return segments.length > 0 && segments[0] === this.protectedSection;
    }

    private protectedKeyError(): Error {
        return new Error(`Access to protected "${this.protectedSection}" section is forbidden`);
    }

    private derivePasswordHash(password: string, salt: string): Promise<Buffer> {
        return new Promise((resolve, reject) => {
            scrypt(password, Buffer.from(salt, "hex"), 64, (error, key) => {
                if (error) reject(error);
                else resolve(key);
            });
        });
    }

    private safeSegment(segment: string): boolean {
        return segment !== "__proto__" && segment !== "prototype" && segment !== "constructor";
    }

    protected async read(): Promise<DataType> {
        try {
            return JSON.parse(await fs.readFile(this.storagePath, "utf8")) as DataType;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
            throw error;
        }
    }

    protected async write(value: DataType): Promise<void> {
        await fs.mkdir(path.dirname(this.storagePath), { recursive: true });
        await fs.writeFile(this.storagePath, JSON.stringify(value, null, 2), "utf8");
    }

    async getItem(key: string): Promise<DataType> {
        const segments = this.normalizeKey(key);
        if (this.isProtectedKey(segments)) return null;

        const data = await this.read();
        if (segments.length === 0) return this.redactProtectedSection(data);

        let current: unknown = data;
        for (const segment of segments) {
            if (!this.safeSegment(segment)
                || typeof current !== "object"
                || current === null) return null;
            current = (current as Record<string, unknown>)[segment];
            if (current === undefined) return null;
        }
        return current as DataType;
    }

    async authenticate(username: string, password: string): Promise<AuthenticatedUser | null> {
        const data = await this.read();
        if (!this.isObject(data)) return null;
        const security = data[this.protectedSection];
        if (!this.isObject(security) || !Array.isArray(security.users)) return null;

        const user = security.users.find(candidate =>
            this.isObject(candidate) && candidate.username === username
        );
        if (!this.isObject(user)
            || typeof user.salt !== "string"
            || typeof user.passwordHash !== "string"
            || !/^(?:[\da-f]{2}){16,}$/i.test(user.salt)
            || !/^[\da-f]{128}$/i.test(user.passwordHash)) return null;

        const expectedHash = Buffer.from(user.passwordHash, "hex");
        const actualHash = await this.derivePasswordHash(password, user.salt);
        if (!timingSafeEqual(actualHash, expectedHash)) return null;

        return {
            username,
            admin: user.admin === true,
        };
    }

    async changePassword(
        username: string,
        currentPassword: string,
        newPassword: string
    ): Promise<boolean> {
        const operation = this.writeQueue.then(async () => {
            const data = await this.read();
            if (!this.isObject(data)) return false;
            const security = data[this.protectedSection];
            if (!this.isObject(security) || !Array.isArray(security.users)) return false;

            const user = security.users.find(candidate =>
                this.isObject(candidate) && candidate.username === username
            );
            if (!this.isObject(user)
                || typeof user.salt !== "string"
                || typeof user.passwordHash !== "string"
                || !/^(?:[\da-f]{2}){16,}$/i.test(user.salt)
                || !/^[\da-f]{128}$/i.test(user.passwordHash)) return false;

            const expectedHash = Buffer.from(user.passwordHash, "hex");
            const actualHash = await this.derivePasswordHash(currentPassword, user.salt);
            if (!timingSafeEqual(actualHash, expectedHash)) return false;

            const salt = randomBytes(16).toString("hex");
            user.salt = salt;
            user.passwordHash = (await this.derivePasswordHash(newPassword, salt)).toString("hex");
            await this.write(data);
            return true;
        });

        this.writeQueue = operation.then(() => undefined);
        return operation;
    }

    async createUser(
        username: string,
        password: string,
        admin = false
    ): Promise<AuthenticatedUser | null> {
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

    async setItem(key: string, value: DataType): Promise<void> {
        const segments = this.normalizeKey(key);
        if (segments.length === 0) {
            const operation = this.writeQueue.then(async () => {
                const current = await this.read();
                const currentRoot = this.ensureProtectedSection(current);
                const protectedSection = currentRoot[this.protectedSection]!;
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

            let current: Record<string, DataType> | DataType[] = root;
            for (let index = 0; index < segments.length - 1; index++) {
                const segment = segments[index]!;
                const nextSegment = segments[index + 1]!;
                const existing = (current as Record<string, DataType>)[segment];
                if (typeof existing !== "object" || existing === null) {
                    (current as Record<string, DataType>)[segment] =
                        /^\d+$/.test(nextSegment) ? [] : {};
                }
                current = (current as Record<string, DataType>)[segment] as Record<string, DataType> | DataType[];
            }

            const last = segments[segments.length - 1]!;
            (current as Record<string, DataType>)[last] = value;
            await this.write(root);
        });

        this.writeQueue = operation;
        await operation;
    }

    async removeItem(key: string): Promise<void> {
        const segments = this.normalizeKey(key);
        if (segments.length === 0) {
            const operation = this.writeQueue.then(async () => {
                const current = await this.read();
                const currentRoot = this.ensureProtectedSection(current);
                await this.write({
                    [this.protectedSection]: currentRoot[this.protectedSection]!,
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

            let current: unknown = root;
            for (let index = 0; index < segments.length - 1; index++) {
                if (typeof current !== "object" || current === null) return;
                current = (current as Record<string, unknown>)[segments[index]!];
            }
            if (typeof current !== "object" || current === null) return;

            const last = segments[segments.length - 1]!;
            if (Array.isArray(current) && /^\d+$/.test(last)) {
                current.splice(Number(last), 1);
            } else {
                delete (current as Record<string, DataType>)[last];
            }
            await this.write(root);
        });

        this.writeQueue = operation;
        await operation;
    }

    close(): void {}
}
