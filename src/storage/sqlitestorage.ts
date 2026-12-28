import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DataStorage, DataType } from "./storage.d.ts";

export class SqliteStorage implements DataStorage {
    readonly #database: DatabaseSync;
    #loaded: boolean = false;
    #data: DataType = {};

    constructor(databasePath: string) {
        mkdirSync(path.dirname(databasePath), { recursive: true });
        this.#database = new DatabaseSync(databasePath);
        this.#createDataTable();
    }

    #createDataTable(): void {
        this.#database.exec(`
            CREATE TABLE IF NOT EXISTS basejumper_data (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                json TEXT NOT NULL
            );
            INSERT OR IGNORE INTO basejumper_data (id, json) VALUES (1, '{}');
        `);
    }

    async #read(): Promise<void> {
        if (this.#loaded) return;
        try {
            const row = this.#database.prepare(
                "SELECT json FROM basejumper_data WHERE id = 1"
            ).get() as { json: string } | undefined;
            if (row) {
                this.#data = JSON.parse(row.json) as DataType;
            }
            this.#loaded = true;
        } catch (error) {
            this.#loaded = false;
            throw error;
        }
    }

    async #write(): Promise<void> {
        const json = JSON.stringify(this.#data);
        this.#database.prepare(
            "UPDATE basejumper_data SET json = ? WHERE id = 1"
        ).run(json);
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

    close(): void {
        this.#database.close();
    }
}
