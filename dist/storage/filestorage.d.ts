import type { AuthenticatedUser, DataType, DataStorage } from "./storage.d.ts";
export declare class FileStorage implements DataStorage {
    private readonly storagePath;
    private writeQueue;
    private readonly protectedSection;
    constructor(storagePath: string);
    private normalizeKey;
    private isObject;
    private ensureProtectedSection;
    private redactProtectedSection;
    private isProtectedKey;
    private protectedKeyError;
    private derivePasswordHash;
    private safeSegment;
    protected read(): Promise<DataType>;
    protected write(value: DataType): Promise<void>;
    getItem(key: string): Promise<DataType>;
    authenticate(username: string, password: string): Promise<AuthenticatedUser | null>;
    changePassword(username: string, currentPassword: string, newPassword: string): Promise<boolean>;
    createUser(username: string, password: string, admin?: boolean): Promise<AuthenticatedUser | null>;
    setItem(key: string, value: DataType): Promise<void>;
    removeItem(key: string): Promise<void>;
    close(): void;
}
//# sourceMappingURL=filestorage.d.ts.map