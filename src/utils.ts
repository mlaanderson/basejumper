import { scrypt } from "crypto";


export function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function derivePasswordHash(password: string, salt: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scrypt(password, Buffer.from(salt, "hex"), 64, (error, key) => {
            if (error) reject(error);
            else resolve(key);
        });
    });
}