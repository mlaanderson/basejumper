import fs from "node:fs/promises";
import path from "node:path";
import type { DataType, DataStorage } from "./storage.d.ts";

export class FileStorage implements DataStorage {
    private readonly storagePath: string;
    private writeQueue: Promise<void> = Promise.resolve();

    constructor(storagePath: string) {
        this.storagePath = storagePath;
    }

    private normalizeKey(key: string): string[] {
        const normalized = key.trim()
            .replace(/^\//, "")
            .replace(/\[(\d+)\]/g, ".$1")
            .replace(/[./]+/g, "/");
        return normalized ? normalized.split("/").filter(Boolean) : [];
    }

    private isObject(value: unknown): value is Record<string, DataType> {
        return typeof value === "object" && value !== null && !Array.isArray(value);
    }

    private safeSegment(segment: string): boolean {
        return segment !== "__proto__" && segment !== "prototype" && segment !== "constructor";
    }

    protected async read(): Promise<DataType> {
        try {
            return JSON.parse(await fs.readFile(this.storagePath, "utf8")) as DataType;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
            throw error;
        }
    }

    protected async write(value: DataType): Promise<void> {
        await fs.mkdir(path.dirname(this.storagePath), { recursive: true });
        await fs.writeFile(this.storagePath, JSON.stringify(value, null, 2), "utf8");
    }

    async getItem(key: string): Promise<DataType> {
        const segments = this.normalizeKey(key);
        const data = await this.read();
        if (segments.length === 0) return data;

        let current: unknown = data;
        for (const segment of segments) {
            if (!this.safeSegment(segment)
                || typeof current !== "object"
                || current === null) return null;
            current = (current as Record<string, unknown>)[segment];
            if (current === undefined) return null;
        }
        return current as DataType;
    }

    async setItem(key: string, value: DataType): Promise<void> {
        const segments = this.normalizeKey(key);
        if (segments.some(segment => !this.safeSegment(segment))) {
            throw new Error("Invalid data path");
        }

        const operation = this.writeQueue.then(async () => {
            const data = await this.read();
            const root = this.isObject(data) ? data : {};
            if (segments.length === 0) {
                await this.write(this.isObject(value) ? value : {});
                return;
            }

            let current: Record<string, DataType> | DataType[] = root;
            for (let index = 0; index < segments.length - 1; index++) {
                const segment = segments[index]!;
                const nextSegment = segments[index + 1]!;
                const existing = (current as Record<string, DataType>)[segment];
                if (typeof existing !== "object" || existing === null) {
                    (current as Record<string, DataType>)[segment] =
                        /^\d+$/.test(nextSegment) ? [] : {};
                }
                current = (current as Record<string, DataType>)[segment] as Record<string, DataType> | DataType[];
            }
            (current as Record<string, DataType>)[segments[segments.length - 1]!] = value;
            await this.write(root);
        });
        this.writeQueue = operation;
        await operation;
    }

    async removeItem(key: string): Promise<void> {
        await this.removeItems([key]);
    }

    async removeItems(keys: string[]): Promise<void> {
        const normalizedKeys = keys.map(key => this.normalizeKey(key));
        if (normalizedKeys.some(segments => segments.some(segment => !this.safeSegment(segment)))) {
            throw new Error("Invalid data path");
        }

        const operation = this.writeQueue.then(async () => {
            if (normalizedKeys.some(segments => segments.length === 0)) {
                await this.write({});
                return;
            }
            const data = await this.read();
            const root = this.isObject(data) ? data : {};

            for (const segments of normalizedKeys) {
                let current: unknown = root;
                for (let index = 0; index < segments.length - 1; index++) {
                    if (typeof current !== "object" || current === null) {
                        current = undefined;
                        break;
                    }
                    current = (current as Record<string, unknown>)[segments[index]!];
                }
                if (typeof current !== "object" || current === null) continue;
                const last = segments[segments.length - 1]!;
                if (Array.isArray(current) && /^\d+$/.test(last)) {
                    current.splice(Number(last), 1);
                } else if (!Array.isArray(current)) {
                    delete (current as Record<string, DataType>)[last];
                }
            }
            await this.write(root);
        });
        this.writeQueue = operation;
        await operation;
    }

    close(): void {}
}
