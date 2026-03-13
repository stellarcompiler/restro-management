const path = require("path");
const express = require("express");
const cors = require("cors");
const { initDatabase } = require("./db");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const app = express();
app.disable("x-powered-by");
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const {
    DB_HOST = "localhost",
    DB_USER = "root",
    DB_PASSWORD = "",
    DB_NAME = "restaurant_inventory",
    DB_PORT = "3306",
    PORT = "5000"
} = process.env;

const isProduction = process.env.NODE_ENV === "production";

const requiredEnv = { DB_HOST, DB_USER, DB_NAME };
const missingEnv = Object.entries(requiredEnv)
    .filter(([, value]) => !value)
    .map(([key]) => key);
if (missingEnv.length > 0) {
    console.error(`Missing required env vars: ${missingEnv.join(", ")}`);
    process.exit(1);
}

const dbPort = Number(DB_PORT);
if (!Number.isInteger(dbPort) || dbPort <= 0) {
    console.error("Invalid DB_PORT value. It must be a positive integer.");
    process.exit(1);
}

const serverPort = Number(PORT);
if (!Number.isInteger(serverPort) || serverPort <= 0) {
    console.error("Invalid PORT value. It must be a positive integer.");
    process.exit(1);
}

const basePoolConfig = {
    host: DB_HOST,
    user: DB_USER,
    password: DB_PASSWORD,
    port: dbPort,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
};

let dbPool;
let server;

const asyncHandler = (handler) => (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

app.get(
    "/ingredients",
    asyncHandler(async (req, res) => {
        const [rows] = await dbPool.query("SELECT * FROM INGREDIENT");
        res.json(rows);
    })
);

app.use((req, res) => {
    res.status(404).json({ error: "Route not found" });
});

app.use((err, req, res, next) => {
    const status = err.statusCode || err.status || 500;
    const message =
        status >= 500 ? "Internal server error" : err.message || "Request failed";

    if (!isProduction) {
        console.error("Unhandled error:", err);
    } else {
        console.error("Unhandled error:", err.message);
    }

    res.status(status).json({ error: message });
});

async function startServer() {
    try {
        dbPool = await initDatabase({
            baseConfig: basePoolConfig,
            databaseName: DB_NAME
        });

        server = app.listen(serverPort, () => {
            console.log(`Server running on port ${serverPort}`);
        });
    } catch (error) {
        console.error("Startup failed:", error.message || error);
        process.exit(1);
    }
}

startServer();

let shuttingDown = false;

const normalizeError = (error) => {
    if (error instanceof Error) return error;
    return new Error(typeof error === "string" ? error : JSON.stringify(error));
};

async function shutdown(signal, error) {
    if (shuttingDown) return;
    shuttingDown = true;

    if (error) {
        const normalized = normalizeError(error);
        console.error(`Shutdown due to ${signal}:`, normalized.message);
    } else {
        console.log(`Received ${signal}, shutting down...`);
    }

    try {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        if (dbPool) {
            await dbPool.end();
        }
    } finally {
        process.exit(error ? 1 : 0);
    }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) =>
    shutdown("unhandledRejection", reason)
);
process.on("uncaughtException", (error) =>
    shutdown("uncaughtException", error)
);
