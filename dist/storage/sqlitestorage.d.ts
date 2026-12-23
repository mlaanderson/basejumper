import type { DataType } from "./storage.d.ts";
import { FileStorage } from "./filestorage.js";
export declare class SqliteStorage extends FileStorage {
    private readonly database;
    constructor(databasePath: string);
    protected read(): Promise<DataType>;
    protected write(value: DataType): Promise<void>;
    close(): void;
}
//# sourceMappingURL=sqlitestorage.d.ts.map