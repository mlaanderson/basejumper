import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DataType } from "./storage.d.ts";
import { FileStorage } from "./filestorage.js";

export class SqliteStorage extends FileStorage {
    private readonly database: DatabaseSync;

    constructor(databasePath: string) {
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

    protected override async read(): Promise<DataType> {
        const row = this.database
            .prepare("SELECT json FROM basejumper_data WHERE id = 1")
            .get() as { json?: unknown } | undefined;
        if (!row || typeof row.json !== "string") return {};
        return JSON.parse(row.json) as DataType;
    }

    protected override async write(value: DataType): Promise<void> {
        this.database
            .prepare(`
                INSERT INTO basejumper_data (id, json)
                VALUES (1, ?)
                ON CONFLICT(id) DO UPDATE SET json = excluded.json
            `)
            .run(JSON.stringify(value));
    }

    close(): void {
        this.database.close();
    }
}
