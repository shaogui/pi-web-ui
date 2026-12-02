import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { rm } from "node:fs/promises";
import { makeTestTmpDir } from "../helpers/tmp.js";
import { registerCanvasMediaRoutes } from "../../server/canvas/canvas-media-routes.js";
import { resolveCanvasMediaFile, writeCanvasAudioMedia } from "../../server/canvas/canvas-media.js";

describe("Canvas media routes", () => {
	let dir: string;
	let server: Server;
	let base: string;
	let file: string;

	beforeEach(async () => {
		dir = await makeTestTmpDir("canvas-media-route");
		const media = await writeCanvasAudioMedia(dir, "g", "run", "node", new Uint8Array([1, 2, 3, 4]), "wav");
		file = media.path.split(/[\\/]/).pop()!;
		const app = express();
		registerCanvasMediaRoutes(app, dir);
		server = await new Promise<Server>((resolve) => {
			const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
		});
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("missing test server address");
		base = `http://127.0.0.1:${address.port}`;
	});

	afterEach(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await rm(dir, { recursive: true, force: true });
	});

	it("serves audio with its MIME type and rejects traversal", async () => {
		const response = await fetch(`${base}/api/canvas/media/g/run/${file}`);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("audio/wav");
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
		expect((await fetch(`${base}/api/canvas/media/g/run/%2e%2e%2f${file}`)).status).toBe(404);
		expect(resolveCanvasMediaFile(dir, "../g", "run", file)).toBeNull();
	});
});
