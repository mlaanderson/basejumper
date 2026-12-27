import type { DataStorage, DataType } from "./storage.d.ts";
export declare class SqliteStorage implements DataStorage {
    #private;
    private readonly database;
    constructor(databasePath: string);
    private createDataTable;
    private insertValue;
    getItem(key: string): Promise<DataType>;
    setItem(key: string, value: DataType): Promise<void>;
    removeItem(key: string): Promise<void>;
    removeItems(keys: string[]): Promise<void>;
    close(): void;
}
//# sourceMappingURL=sqlitestorage.d.ts.map