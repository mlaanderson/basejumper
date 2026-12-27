import { scrypt } from "crypto";
export function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function derivePasswordHash(password, salt) {
    return new Promise((resolve, reject) => {
        scrypt(password, Buffer.from(salt, "hex"), 64, (error, key) => {
            if (error)
                reject(error);
            else
                resolve(key);
        });
    });
}
//# sourceMappingURL=utils.js.map