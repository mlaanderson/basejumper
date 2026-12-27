import fs from "node:fs/promises";
import path from "node:path";
export class FileStorage {
    storagePath;
    writeQueue = Promise.resolve();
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
        const data = await this.read();
        if (segments.length === 0)
            return data;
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
    async setItem(key, value) {
        const segments = this.normalizeKey(key);
        if (segments.some(segment => !this.safeSegment(segment))) {
            throw new Error("Invalid data path");
        }
        const operation = this.writeQueue.then(async () => {
            const data = await this.read();
            const root = this.isObject(data) ? data : {};
            if (segments.length === 0) {
                await this.write(this.isObject(value) ? value : {});
                return;
            }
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
            current[segments[segments.length - 1]] = value;
            await this.write(root);
        });
        this.writeQueue = operation;
        await operation;
    }
    async removeItem(key) {
        await this.removeItems([key]);
    }
    async removeItems(keys) {
        const normalizedKeys = keys.map(key => this.normalizeKey(key));
        if (normalizedKeys.some(segments => segments.some(segment => !this.safeSegment(segment)))) {
            throw new Error("Invalid data path");
        }
        const operation = this.writeQueue.then(async () => {
            if (normalizedKeys.some(segments => segments.length === 0)) {
                await this.write({});
                return;
            }
            const data = await this.read();
            const root = this.isObject(data) ? data : {};
            for (const segments of normalizedKeys) {
                let current = root;
                for (let index = 0; index < segments.length - 1; index++) {
                    if (typeof current !== "object" || current === null) {
                        current = undefined;
                        break;
                    }
                    current = current[segments[index]];
                }
                if (typeof current !== "object" || current === null)
                    continue;
                const last = segments[segments.length - 1];
                if (Array.isArray(current) && /^\d+$/.test(last)) {
                    current.splice(Number(last), 1);
                }
                else if (!Array.isArray(current)) {
                    delete current[last];
                }
            }
            await this.write(root);
        });
        this.writeQueue = operation;
        await operation;
    }
    close() { }
}
//# sourceMappingURL=filestorage.js.map