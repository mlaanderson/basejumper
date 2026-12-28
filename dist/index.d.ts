import { SqliteStorage } from "./storage/sqlitestorage.js";
import { BaseJumper } from "./basejumper.js";
import { FileStorage } from "./storage/filestorage.js";
import { BaseJumperClient } from "./node-basejumper.js";
export { BaseJumper, FileStorage, SqliteStorage, BaseJumperClient };
export default function ServeData(web_path: string, local_path: string): {
    router: import("express").Router;
    web_socket: (socket: import("ws").WebSocket, request: import("node:http").IncomingMessage) => Promise<void>;
    shutdown: () => Promise<void>;
};
//# sourceMappingURL=index.d.ts.map