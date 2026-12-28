import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
export class SqliteStorage {
    #database;
    #loaded = false;
    #data = {};
    constructor(databasePath) {
        mkdirSync(path.dirname(databasePath), { recursive: true });
        this.#database = new DatabaseSync(databasePath);
        this.#createDataTable();
    }
    #createDataTable() {
        this.#database.exec(`
            CREATE TABLE IF NOT EXISTS basejumper_data (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                json TEXT NOT NULL
            );
            INSERT OR IGNORE INTO basejumper_data (id, json) VALUES (1, '{}');
        `);
    }
    async #read() {
        if (this.#loaded)
            return;
        try {
            const row = this.#database.prepare("SELECT json FROM basejumper_data WHERE id = 1").get();
            if (row) {
                this.#data = JSON.parse(row.json);
            }
            this.#loaded = true;
        }
        catch (error) {
            this.#loaded = false;
            throw error;
        }
    }
    async #write() {
        const json = JSON.stringify(this.#data);
        this.#database.prepare("UPDATE basejumper_data SET json = ? WHERE id = 1").run(json);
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
    close() {
        this.#database.close();
    }
}
//# sourceMappingURL=sqlitestorage.js.map