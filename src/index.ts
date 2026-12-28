import type { ServerConfig } from "express-httpd";
import { SqliteStorage } from "./storage/sqlitestorage.js";
import path from "node:path";
import { parseArgs } from "node:util";
import { BaseJumper } from "./basejumper.js";
import { FileStorage } from "./storage/filestorage.js";
import { BaseJumperClient } from "./node-basejumper.js";
import type { DataStorage } from "./storage/storage.js";

export { BaseJumper, FileStorage, SqliteStorage, BaseJumperClient }

let serverStorage: DataStorage | undefined = undefined;

export default function ServeData(web_path: string, local_path: string) {
    if (!serverStorage) {
        serverStorage = new SqliteStorage(path.join(local_path, ".data.sqlite"));
    }
    const dataServer = new BaseJumper(local_path, serverStorage);

    return {
        router: dataServer.router,
        web_socket: dataServer.incomingMessage.bind(dataServer),
        shutdown: dataServer.shutdown.bind(dataServer),
    }
}

if (import.meta.main) {
    async function main() {
        const { values } = parseArgs({
            options: {
                create: { type: "string" },
                password: { type: "string" },
                sqlite: { type: "string" },
                file: { type: "string" }
            }
        });

        let storage: DataStorage;

        if (values.file) {
            storage = new FileStorage(path.resolve(values.file));
        } else if (values.sqlite) {
            storage = new SqliteStorage(path.resolve(values.sqlite));
        } else {
            storage = new SqliteStorage(path.resolve('.data.sqlite'));
        }

        if (values.create !== undefined) {
            const username = values.create;
            const password = values.password ?? process.env.BASEJUMPER_ADMIN_PASSWORD;
            if (!password) {
                throw new Error(
                    "Provide the password with --password or BASEJUMPER_ADMIN_PASSWORD"
                );
            }

            try {
                const user = await BaseJumper.createUser(storage, username, password, true);
                if (!user) throw new Error(`User "${username}" already exists`);
            } finally {
                storage.close();
            }
            console.log(`Created admin user "${username}".`);
            return;
        }
        if (values.password !== undefined) {
            throw new Error("--password requires --create");
        }

        let config: ServerConfig = {
            port: 80,
            web_sockets: true,
            standalone: {
                local_path: ".",
                web_path: "/"
            }
        };

        let {Server} = (await import("express-httpd"));
        serverStorage = storage;

        let server = new Server(config);
        await server.listen();
        console.log(`Server is running on port ${config.port}`);
    }

    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
