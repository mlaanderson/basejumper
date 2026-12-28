import type { DataType, DataStorage } from "./storage.d.ts";
export declare class FileStorage implements DataStorage {
    #private;
    constructor(storagePath: string);
    getItem(key: string): Promise<DataType>;
    setItem(key: string, value: DataType): Promise<void>;
    removeItem(key: string): Promise<void>;
    removeItems(keys: string[]): Promise<void>;
    close(): void;
}
//# sourceMappingURL=filestorage.d.ts.map