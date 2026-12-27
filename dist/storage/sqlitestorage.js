import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { FileStorage } from "./filestorage.js";
export class SqliteStorage {
    database;
    constructor(databasePath) {
        mkdirSync(path.dirname(databasePath), { recursive: true });
        this.database = new DatabaseSync(databasePath);
        const columns = this.database
            .prepare("PRAGMA table_info(basejumper_data)")
            .all();
        const legacyColumns = columns.map(column => column.name);
        if (legacyColumns.includes("id") && legacyColumns.includes("json")) {
            const row = this.database.prepare("SELECT json FROM basejumper_data WHERE id = 1").get();
            const legacyValue = typeof row?.json === "string"
                ? JSON.parse(row.json)
                : {};
            this.database.exec("ALTER TABLE basejumper_data RENAME TO basejumper_data_legacy");
            this.createDataTable();
            this.insertValue("", legacyValue);
            this.database.exec("DROP TABLE basejumper_data_legacy");
        }
        else {
            this.createDataTable();
        }
    }
    createDataTable() {
        this.database.exec(`
            CREATE TABLE IF NOT EXISTS basejumper_data (
                key TEXT PRIMARY KEY,
                value TEXT,
                type TEXT NOT NULL
            );
        `);
    }
    insertValue(key, value) {
        console.log(`Inserting value for key "${key}":`, value);
        if (typeof value === "object" && value !== null) {
            const type = Array.isArray(value) ? "array" : "object";
            this.database.prepare("INSERT OR REPLACE INTO basejumper_data (key, value, type) VALUES (?, NULL, ?)").run(key, type);
            if (Array.isArray(value)) {
                value.forEach((child, index) => this.insertValue(key ? `${key}.${index}` : String(index), child));
            }
            else {
                Object.entries(value).forEach(([childKey, child]) => this.insertValue(key ? `${key}.${childKey}` : childKey, child));
            }
            return;
        }
        const type = value === null ? "null" : typeof value;
        this.database.prepare("INSERT OR REPLACE INTO basejumper_data (key, value, type) VALUES (?, ?, ?)").run(key, JSON.stringify(value), type);
    }
    #parseSimpleRow(row) {
        if (row.type === "null")
            return null;
        return JSON.parse(row.value ?? "null");
    }
    async getItem(key) {
        let row = this.database.prepare("SELECT key, value, type FROM basejumper_data WHERE key = ?").get(key);
        if (key === "" && !row) {
            row = { key: "", value: null, type: "object" };
        }
        if (!row)
            return null;
        if (row.type === "object" || row.type === "array") {
            const rows = this.database.prepare("SELECT key, value, type FROM basejumper_data WHERE key LIKE ?").all(key + (key ? "." : "") + "%");
            rows.unshift(row); // Include the root row in the list of rows to process
            const buildStructure = (parentKey) => {
                const parentRow = rows.find(r => r.key === parentKey);
                if (!parentRow)
                    return null;
                if (parentRow.type !== "object" && parentRow.type !== "array") {
                    const result = this.#parseSimpleRow(parentRow);
                    return result;
                }
                const container = parentRow.type === "array" ? [] : {};
                const prefix = parentKey ? `${parentKey}.` : "";
                const childRows = rows.filter(r => {
                    if (r.key === parentKey)
                        return false;
                    if (!r.key.startsWith(prefix))
                        return false;
                    const relativeKey = r.key.slice(prefix.length);
                    return relativeKey !== "" && !relativeKey.includes(".");
                });
                for (const childRow of childRows) {
                    const relativeKey = childRow.key.slice(prefix.length);
                    if (parentRow.type === "array") {
                        container[Number(relativeKey)] = buildStructure(childRow.key);
                    }
                    else {
                        container[relativeKey] = buildStructure(childRow.key);
                    }
                }
                return container;
            };
            return buildStructure(key);
        }
        const result = this.#parseSimpleRow(row);
        return result;
    }
    async setItem(key, value) {
        this.database.exec("BEGIN");
        try {
            // Remove existing entries for the key and its children
            const prefix = key ? `${key}.` : "";
            this.database.prepare("DELETE FROM basejumper_data WHERE key = ? OR key LIKE ?").run(key, prefix + "%");
            this.insertValue(key, value);
            this.database.exec("COMMIT");
        }
        catch (error) {
            this.database.exec("ROLLBACK");
            throw error;
        }
    }
    async removeItem(key) {
        this.database.exec("BEGIN");
        try {
            const prefix = key ? `${key}.` : "";
            this.database.prepare("DELETE FROM basejumper_data WHERE key = ? OR key LIKE ?").run(key, prefix + "%");
            this.database.exec("COMMIT");
        }
        catch (error) {
            this.database.exec("ROLLBACK");
            throw error;
        }
    }
    async removeItems(keys) {
        this.database.exec("BEGIN");
        try {
            for (const key of keys) {
                const prefix = key ? `${key}.` : "";
                this.database.prepare("DELETE FROM basejumper_data WHERE key = ? OR key LIKE ?").run(key, prefix + "%");
            }
            this.database.exec("COMMIT");
        }
        catch (error) {
            this.database.exec("ROLLBACK");
            throw error;
        }
    }
    close() {
        this.database.close();
    }
}
//# sourceMappingURL=sqlitestorage.js.map