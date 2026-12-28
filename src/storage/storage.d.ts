/**
 * JSON-compatible data accepted by storage providers.
 */
export type DataType =
    | string
    | number
    | boolean
    | Record<string, DataType>
    | DataType[]
    | null;

/**
 * Public identity returned after successful authentication or user creation.
 */
export interface AuthenticatedUser {
    username: string;
    admin: boolean;
}

/**
 * Asynchronous storage contract used by the BaseJumper server.
 *
 * Keys identify paths in the JSON document and may use dot, slash, or
 * bracket-index notation. Storage providers are data-only; security policy
 * and authentication are implemented by BaseJumper.
 */
export interface DataStorage {
    /**
     * Reads the value at a path.
     * @param key Path to read; an empty path reads the complete root.
     * @returns The stored value, or `null` when the path does not exist.
     */
    getItem(key: string): Promise<DataType>;

    /**
     * Writes a value at a path.
     * @param key Path to write.
     * @param value JSON-compatible value to store.
     */
    setItem(key: string, value: DataType): Promise<void>;

    /**
     * Removes the value at a path.
     * @param key Path to remove; an empty path clears the root.
     */
    removeItem(key: string): Promise<void>;

    /**
     * Removes values at the list of paths
     * @param keys List of paths to remove
     */
    removeItems(keys: string[]): Promise<void>;

    /**
     * Closes the underlying storage
     */
    close(): void;
}
