import fs from "node:fs/promises";
import path from "node:path";
import type { DataType, DataStorage } from "./storage.d.ts";

export class FileStorage implements DataStorage {
    readonly #storagePath: string;
    #loaded: boolean = false;
    #data: DataType = {};

    constructor(storagePath: string) {
        this.#storagePath = storagePath;
    }

    async #read(): Promise<void> {
        if (this.#loaded) return;
        try {
            const data = await fs.readFile(this.#storagePath, "utf-8");
            this.#loaded = true;
            this.#data = JSON.parse(data) as DataType;
        } catch (error) {
            this.#loaded = false;
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
                this.#loaded = true;
                this.#data = {};
            }
            throw error;
        }
    }

    async #write(): Promise<void> {
        await fs.mkdir(path.dirname(this.#storagePath), { recursive: true });
        await fs.writeFile(this.#storagePath, JSON.stringify(this.#data, null, 2), "utf-8");
    }

    async getItem(key: string): Promise<DataType> {
        await this.#read();
        if (key === "") {
            return this.#data;
        }
        const keys = key.split(".");
        let current: DataType = this.#data;
        for (const k of keys) {
            if (typeof current !== "object" || current === null) {
                return {} as DataType;
            }
            current = (current as Record<string, unknown>)[k];
        }
        return current as DataType;
    }

    async setItem(key: string, value: DataType): Promise<void> {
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
        let current: DataType = this.#data;
        for (const k of keys) {
            if (typeof current !== "object" || current === null) {
                throw new Error("Invalid key");
            }
            current = (current as Record<string, unknown>)[k];
        }
        (current as Record<string, unknown>)[lastKey] = value;
        await this.#write();
    }

    async removeItem(key: string): Promise<void> {
        await this.#read();
        const keys = key.split(".");
        const lastKey = keys.pop();
        if (lastKey === undefined) {
            throw new Error("Invalid key");
        }
        let current: DataType = this.#data;
        for (const k of keys.slice(0, -1)) {
            if (typeof current !== "object" || current === null) {
                return;
            }
            current = (current as Record<string, unknown>)[k];
        }
        delete (current as Record<string, unknown>)[lastKey];
        await this.#write();
    }

    async removeItems(keys: string[]): Promise<void> {
        await this.#read();
        for (const key of keys) {
            await this.removeItem(key);
        }
    }

    close(): void {}
}
