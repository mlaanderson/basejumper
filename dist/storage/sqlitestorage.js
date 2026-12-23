import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { FileStorage } from "./filestorage.js";
export class SqliteStorage extends FileStorage {
    database;
    constructor(databasePath) {
        super(databasePath);
        mkdirSync(path.dirname(databasePath), { recursive: true });
        this.database = new DatabaseSync(databasePath);
        this.database.exec(`
            CREATE TABLE IF NOT EXISTS basejumper_data (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                json TEXT NOT NULL
            );
            INSERT OR IGNORE INTO basejumper_data (id, json) VALUES (1, '{}');
        `);
    }
    async read() {
        const row = this.database
            .prepare("SELECT json FROM basejumper_data WHERE id = 1")
            .get();
        if (!row || typeof row.json !== "string")
            return {};
        return JSON.parse(row.json);
    }
    async write(value) {
        this.database
            .prepare(`
                INSERT INTO basejumper_data (id, json)
                VALUES (1, ?)
                ON CONFLICT(id) DO UPDATE SET json = excluded.json
            `)
            .run(JSON.stringify(value));
    }
    close() {
        this.database.close();
    }
}
//# sourceMappingURL=sqlitestorage.js.map