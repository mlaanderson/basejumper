declare module "express-httpd" {
    import type express from "express";
    import type http from "node:http";
    import type { WebSocket } from "ws";

    export interface SSLConfig {
        port: number;
        redirect?: boolean;
        keyFile: string;
        certFile: string;
    }

    export interface AppConfig {
        local_path: string;
        web_path: string;
    }

    export interface UserFolders {
        user_root: string;
        public_folder: string;
    }

    export interface ServerConfig {
        port: number;
        app_directory?: string;
        standalone?: AppConfig;
        web_sockets?: boolean;
        allow_static?: boolean;
        static_folder_list?: boolean;
        user_folders?: UserFolders;
        ssl?: SSLConfig;
    }

    export interface PackageJson {
        main: string;
        disabled?: boolean;
    }

    export interface AppRoute {
        router: express.Router;
        shutdown?: () => Promise<void>;
        web_socket?: (socket: WebSocket, request: http.IncomingMessage) => void | Promise<void>;
    }

    export type AppInitializer = (
        web_path: string,
        local_path: string
    ) => Promise<AppRoute>;

    export class Server {
        constructor(config: ServerConfig);

        config: ServerConfig;
        apps: AppConfig[];
        mounted_apps: Record<string, AppRoute>;
        shutdowns: Array<() => Promise<void>>;
        app: express.Express;

        readonly Service: {
            router: express.Express;
            shutdown: () => Promise<void>;
        };

        redirectHttp(
            request: express.Request,
            response: express.Response,
            next: express.NextFunction
        ): void;
        scan_apps(): Promise<void>;
        mount_app(webapp: AppConfig): Promise<boolean>;
        shutdown(): Promise<void>;
        handleIncomingWebSocket(
            socket: WebSocket,
            request: http.IncomingMessage
        ): void;
        listen(): Promise<void>;
    }
}
