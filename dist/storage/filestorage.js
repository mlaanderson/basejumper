import fs from "node:fs/promises";
import path from "node:path";
export class FileStorage {
    #storagePath;
    #loaded = false;
    #data = {};
    constructor(storagePath) {
        this.#storagePath = storagePath;
    }
    async #read() {
        if (this.#loaded)
            return;
        try {
            const data = await fs.readFile(this.#storagePath, "utf-8");
            this.#loaded = true;
            this.#data = JSON.parse(data);
        }
        catch (error) {
            this.#loaded = false;
            if (error.code === "ENOENT") {
                this.#loaded = true;
                this.#data = {};
            }
            throw error;
        }
    }
    async #write() {
        await fs.mkdir(path.dirname(this.#storagePath), { recursive: true });
        await fs.writeFile(this.#storagePath, JSON.stringify(this.#data, null, 2), "utf-8");
    }
    async getItem(key) {
        await this.#read();
        if (key === "") {
            return this.#data;
        }
        const keys = key.split(".");
        let current = this.#data;
        for (const k of keys) {
            if (typeof current !== "object" || current === null) {
                return {};
            }
            current = current[k];
        }
        return current;
    }
    async setItem(key, value) {
        await this.#read();
        if (key === "") {
            this.#data = value;
            await this.#write();
            return;
        }
        const keys = key.split(".");
        const lastKey = keys.pop();
        if (lastKey === undefined) {
            throw new Error("Invalid key");
        }
        let current = this.#data;
        for (const k of keys) {
            if (typeof current !== "object" || current === null) {
                throw new Error("Invalid key");
            }
            current = current[k];
        }
        current[lastKey] = value;
        await this.#write();
    }
    async removeItem(key) {
        await this.#read();
        const keys = key.split(".");
        const lastKey = keys.pop();
        if (lastKey === undefined) {
            throw new Error("Invalid key");
        }
        let current = this.#data;
        for (const k of keys.slice(0, -1)) {
            if (typeof current !== "object" || current === null) {
                return;
            }
            current = current[k];
        }
        delete current[lastKey];
        await this.#write();
    }
    async removeItems(keys) {
        await this.#read();
        for (const key of keys) {
            await this.removeItem(key);
        }
    }
    close() { }
}
//# sourceMappingURL=filestorage.js.map