# BaseJumper

BaseJumper is a WebSocket-backed JSON database service for browsers and NodeJS.

## Browser module

Load the client as an ES module:

```html
<script type="module">
import { BaseJumperClient } from "/basejumper.js";

const db = new BaseJumperClient();
await db.connect();
</script>
```

`BaseJumperClient` accepts an optional WebSocket URL. If omitted, it derives `ws://` or
`wss://` from `window.location.host` and the current page protocol.

```js
const db = new BaseJumperClient("ws://localhost:8080");
```

## Node.js module

`node-basejumper` is the TypeScript Node.js client. It mirrors the browser
client API and uses the `ws` package for WebSocket connections.

The package entry point exports `NodeBaseJumper` as a named export. Its default
URL is `ws://localhost` when `url` is omitted.

```js
import { BaseJumperClient } from "./dist/index.js";

const db = new BaseJumperClient("ws://localhost");
await db.connect();
await db.login("michael", password);

const profile = await db.get("users/alice");
await db.set("users/alice/status", "active");

const subscription = db.subscribe("users/alice", value => {
  console.log(value);
});

await subscription.unsubscribe();
db.close();
```

You can also import the client directly from `dist/node-basejumper.js`:

```js
import { BaseJumperClient } from "./dist/node-basejumper.js";
```

## Client API

| Method | Description |
| --- | --- |
| `new BaseJumperClient(url?)` | Creates a client; defaults to `ws://localhost` for Node.js, on the browser it defaults to building the `url` from the current connection. |
| `connect()` | Opens the WebSocket connection and resolves with the client. Called automatically if the connection is not active. |
| `login(username, password)` | Authenticates the connection. |
| `logout()` | Logs out and clears client subscriptions. |
| `changePassword(currentPassword, newPassword)` | Changes the authenticated user's password. |
| `createUser(username, password, admin?)` | Creates a user; requires an authenticated admin. |
| `get(key)` | Reads a value at a database path. |
| `set(key, value)` | Writes a JSON-compatible value at a database path. |
| `remove(key)` | Removes a value at a database path. |
| `subscribe(key, callback)` | Subscribes to a path and descendant changes; returns `{ id, unsubscribe }`. |
| `unsubscribe(id, key?)` | Stops a subscription. |
| `addEventListener("error", callback)` | Registers a listener for server error messages. |
| `close()` | Closes the WebSocket connection. |

Commands queue while connecting and operations are rejected if the connection
closes. Use `wss://` URLs and appropriate TLS configuration for production
connections.

## Paths

Database paths identify a location in the JSON document. They may use:

- Slash notation: `"users/alice"`
- Dot notation: `"users.alice"`
- URL-style slash notation: `"/users/alice"`
- Array indexes: `"users[0].name"`

An empty path or `"/"` refers to the root document.

The `#security` top-level section is reserved and protected. It cannot be read,
written, removed, or subscribed to through the database API. Root reads redact
this section. Authentication is required for database operations. Non-admin
users may read and write paths, while only admins may replace or clear the root;
root changes preserve `#security`.

Store users in `#security.users` with a username, a 16-byte-or-longer salt
encoded as hexadecimal, a 64-byte scrypt password hash encoded as hexadecimal,
and an optional `admin: true` flag. Derive each hash with Node.js `scrypt`
using the password and decoded-hex salt. The `#security` section must be
provisioned outside the database API.

## Storage providers

`FileStorage` stores the JSON document in a file. `SqliteStorage` stores that
same document in a SQLite database using Node.js's built-in `node:sqlite`
module (Node.js 22.5 or newer):

```js
import { SqliteStorage } from "./dist/storage/sqlitestorage.js";
import { BaseJumper } from "./dist/index.js";

const storage = new SqliteStorage("./data/basejumper.sqlite");
const database = new BaseJumper(".", storage);
```

The SQLite provider implements the same storage behavior as
`FileStorage`. Call `storage.close()` when shutting down the application.

## Server startup

Run the standalone server with the default command:

```sh
npm start
```

The standalone entry point starts `express-httpd` on port 80 and serves the
application from the current directory.

To create an admin user in `.data.sqlite` and exit, provide a username with
`--create` and a password:

```sh
npm run build
npm start -- --create admin@example.org --password "<password>"
```

Alternatively, set `BASEJUMPER_ADMIN_PASSWORD` instead of passing the password
as a command-line argument. The command fails if that username already exists.

```sh
BASEJUMPER_ADMIN_PASSWORD="<password>" npm start -- --create admin@example.org
```

`--password` without `--create` is rejected.

### Embedding in an Express application

The package entry point exports `BaseJumper`, `FileStorage`, `SqliteStorage`,
and a default `ServeData(web_path, local_path)` helper. `ServeData` creates a
SQLite-backed server in `local_path`, returning its Express router,
WebSocket handler, and shutdown function:

```js
import ServeData, {
  BaseJumper,
  FileStorage,
  SqliteStorage,
} from "./dist/index.js";

const dataServer = ServeData("/", "./");
// dataServer.router
// dataServer.web_socket
// dataServer.shutdown()
```

`ServeData` currently uses `.data.sqlite` under `local_path` for storage.

For direct control, construct `BaseJumper(localPath, storage)` with a storage
provider. Its `router` serves `public/` from `localPath`, and
`incomingMessage(socket, request)` attaches the WebSocket protocol handler.
The static `BaseJumper.createUser(storage, username, password, admin?)` helper
creates a user directly in a storage provider.

## API

### `new BaseJumperClient(url?)`

Creates a browser or Node.js client.

| Parameter | Type | Description |
| --- | --- | --- |
| `url` | `string` | Optional WebSocket URL |

### `connect()`

Opens the WebSocket connection.

```js
await db.connect();
```

Returns `Promise<BaseJumper>`.

### `login(username, password)`

Authenticates this WebSocket connection. Password verification uses scrypt
against the user record in `#security.users`.

```js
const user = await db.login("michael", password);
console.log(user.admin);
```

Returns `Promise<{ username: string, admin: boolean }>`. All data operations
require a successful login. Use `wss://` in production so credentials are
encrypted in transit.

### `logout()`

Logs out this connection and removes its subscriptions. Subsequent data
operations require logging in again.

```js
await db.logout();
```

### `changePassword(currentPassword, newPassword)`

Changes the authenticated user's password after verifying the current one.
The new password must not be empty.

```js
await db.changePassword(currentPassword, newPassword);
```

Returns `Promise<boolean>` resolving to `true` after the scrypt hash and salt
are updated. The current login remains active.

### `createUser(username, password, admin?)`

Creates a user in the protected `#security.users` list. Only an authenticated
admin may create users. The password must not be empty and is stored as a
salted scrypt hash. The optional `admin` argument defaults to `false`.

```js
const user = await db.createUser("new-user", password);
await db.createUser("another-admin", anotherPassword, true);
```

Returns `Promise<{ username: string, admin: boolean }>` for the created user.
An existing username is rejected.

### `get(key)`

Reads a value at `key`.

```js
const profile = await db.get("users/alice");
```

Returns `Promise<unknown>`. Missing values resolve to `null`.

### `set(key, value)`

Writes a JSON-compatible value at `key`.

```js
await db.set("users/alice/name", "Alice");
await db.set("users/alice/preferences", {
  theme: "dark",
});
```

Returns `Promise<unknown>` with the acknowledged value.

### `remove(key)`

Removes the value at `key`.

```js
await db.remove("users/alice/preferences/theme");
```

Returns `Promise<unknown>` after the server acknowledges the operation.

The server WebSocket protocol also supports a bulk remove message with
`action: "remove"` and a `paths` array. `#security` paths cannot be removed,
and clearing the root requires an admin.

### `subscribe(key, callback)`

Registers a callback for the value at `key` and matching descendant changes.

```js
const subscription = db.subscribe("users/alice", value => {
  console.log("Alice changed:", value);
});
```

The callback receives the current value immediately and is called again for
updates to that path or one of its descendants.

Returns:

```js
{
  id: "sub-1",
  unsubscribe: () => Promise
}
```

Stop receiving updates with:

```js
await subscription.unsubscribe();
```

### `unsubscribe(id, key?)`

Stops a subscription by ID. `key` is optional because the client tracks the
subscription internally.

```js
await db.unsubscribe(subscription.id);
```

### `addEventListener(name, callback)`

Registers a client event listener. The currently supported event is `error`.

```js
db.addEventListener("error", detail => {
  console.error(detail.error);
});
```

### `close()`

Closes the WebSocket connection.

```js
db.close();
```

## Error handling

Database and connection errors reject the relevant Promise. Server errors also
emit an `error` event containing a message object with `type`, `error`, `action`,
and `key` fields when provided.

The WebSocket protocol accepts case-insensitive actions and aliases in
addition to the browser client's names. Data actions include `read`/`get`/
`value`, `write`/`set`/`put`/`update`, `remove`/`delete`/`clear`, and
subscribe aliases such as `register`, `on`, `listen`, and `watch`.
