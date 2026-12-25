/** Starts the production server. Written this way so that it also runs on Windows. */
Object.assign(process.env, { NODE_ENV: process.env.NODE_ENV ?? "production" });
await import("../server");
export {};
