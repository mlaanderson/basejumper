import type { AuthenticatedUser, DataType } from "./storage/storage.d.ts";
export type Subscription = {
    id: string;
    unsubscribe: () => Promise<unknown>;
};
/**
 * Node.js WebSocket client for the BaseJumper database service.
 */
declare class BaseJumperClient {
    #private;
    readonly url: string;
    constructor(url?: string);
    /**
     * Opens the WebSocket connection.
     */
    connect(): Promise<this>;
    /**
     * Registers an event listener.
     */
    addEventListener(name: "error", callback: (detail: unknown) => void): this;
    private dispatchEvent;
    /**
     * Closes the WebSocket connection.
     */
    close(): void;
    get(key: string): Promise<unknown>;
    login(username: string, password: string): Promise<AuthenticatedUser>;
    logout(): Promise<unknown>;
    changePassword(currentPassword: string, newPassword: string): Promise<boolean>;
    createUser(username: string, password: string, admin?: boolean): Promise<AuthenticatedUser>;
    set(key: string, value: DataType): Promise<unknown>;
    remove(key: string): Promise<unknown>;
    subscribe(key: string, callback: (value: unknown) => void): Subscription;
    unsubscribe(id: string, key?: string): Promise<unknown>;
}
export { BaseJumperClient };
//# sourceMappingURL=node-basejumper.d.ts.map