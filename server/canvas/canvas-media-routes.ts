import { readFile } from "node:fs/promises";
import type { Express } from "express";
import { canvasAudioMime, resolveCanvasMediaFile } from "./canvas-media.js";

export function registerCanvasMediaRoutes(app: Express, dataDir: string): void {
	app.get("/api/canvas/media/:graphId/:runId/:file", async (req, res) => {
		const path = resolveCanvasMediaFile(
			dataDir,
			String(req.params.graphId),
			String(req.params.runId),
			String(req.params.file),
		);
		if (!path) {
			res.status(404).json({ error: "Canvas media not found" });
			return;
		}
		const format = path.split(".").pop() || "";
		res.setHeader("Content-Type", canvasAudioMime(format));
		res.setHeader(
			"Content-Disposition",
			`attachment; filename="${encodeURIComponent(path.split(/[\\/]/).pop() || "audio")}"`,
		);
		res.setHeader("Cache-Control", "no-store");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.send(await readFile(path));
	});
}
