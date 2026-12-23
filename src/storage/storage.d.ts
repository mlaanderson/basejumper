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
 * bracket-index notation. The top-level `#security` section is reserved:
 * providers must prevent callers from reading or modifying it through these
 * general data methods. Root reads must omit it, and root replacements or
 * clears must preserve it.
 *
 * The authentication methods are optional so storage providers that do not
 * support authentication can still implement basic data access. BaseJumper
 * requires the corresponding method when a client requests that operation.
 */
export interface DataStorage {
    /**
     * Reads the value at a path.
     * @param key Path to read; an empty path reads the root without `#security`.
     * @returns The stored value, or `null` when the path does not exist.
     */
    getItem(key: string): Promise<DataType>;

    /**
     * Writes a value at a path without changing the protected `#security` section.
     * @param key Path to write.
     * @param value JSON-compatible value to store.
     */
    setItem(key: string, value: DataType): Promise<void>;

    /**
     * Removes the value at a path without removing the protected `#security` section.
     * @param key Path to remove; an empty path clears the root data only.
     */
    removeItem(key: string): Promise<void>;

    /**
     * Verifies credentials using the provider's protected user records.
     * @param username User name to authenticate.
     * @param password Plain-text password to verify.
     * @returns The public user identity, or `null` for invalid credentials.
     */
    authenticate?(username: string, password: string): Promise<AuthenticatedUser | null>;

    /**
     * Replaces a user's password after verifying their current password.
     * @param username User whose password is being changed.
     * @param currentPassword Existing password to verify.
     * @param newPassword Replacement password.
     * @returns `true` when changed, or `false` when the user or current password is invalid.
     */
    changePassword?(
        username: string,
        currentPassword: string,
        newPassword: string
    ): Promise<boolean>;

    /**
     * Creates a user with a provider-generated password hash.
     * @param username New user's name.
     * @param password New user's plain-text password.
     * @param admin Whether the user should have the admin role; defaults to `false`.
     * @returns The public identity, or `null` if that username already exists.
     */
    createUser?(
        username: string,
        password: string,
        admin?: boolean
    ): Promise<AuthenticatedUser | null>;
}
