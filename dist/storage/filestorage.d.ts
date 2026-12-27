import type { DataType, DataStorage } from "./storage.d.ts";
export declare class FileStorage implements DataStorage {
    private readonly storagePath;
    private writeQueue;
    constructor(storagePath: string);
    private normalizeKey;
    private isObject;
    private safeSegment;
    protected read(): Promise<DataType>;
    protected write(value: DataType): Promise<void>;
    getItem(key: string): Promise<DataType>;
    setItem(key: string, value: DataType): Promise<void>;
    removeItem(key: string): Promise<void>;
    removeItems(keys: string[]): Promise<void>;
    close(): void;
}
//# sourceMappingURL=filestorage.d.ts.map