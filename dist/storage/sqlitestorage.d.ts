import type { DataStorage, DataType } from "./storage.d.ts";
export declare class SqliteStorage implements DataStorage {
    #private;
    constructor(databasePath: string);
    getItem(key: string): Promise<DataType>;
    setItem(key: string, value: DataType): Promise<void>;
    removeItem(key: string): Promise<void>;
    removeItems(keys: string[]): Promise<void>;
    close(): void;
}
//# sourceMappingURL=sqlitestorage.d.ts.map