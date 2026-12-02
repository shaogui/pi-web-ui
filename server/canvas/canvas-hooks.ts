import { createHash } from "node:crypto";
import type { Express, Request, Response } from "express";
import type { CanvasRunInput } from "../protocol.js";
import { secureCompareTokens } from "../device-center/hub-webhooks.js";
import { canvasTriggerTokenHash } from "./canvas-trigger-store.js";
import type { CanvasTriggerRunner } from "./canvas-triggers.js";

const HOOK_PATH = /^\/api\/canvas\/hooks\/[A-Za-z0-9_-]{1,64}$/;
const TRIGGER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isCanvasHookRequest(req: { method?: string; path?: string }): boolean {
	return (req.method === "GET" || req.method === "POST") && HOOK_PATH.test(req.path || "");
}

export function registerCanvasHookRoutes(app: Express, getRunner: () => CanvasTriggerRunner | undefined): void {
	const handler = async (req: Request, res: Response): Promise<void> => {
		res.setHeader("Cache-Control", "no-store");
		const runner = getRunner();
		if (!runner) {
			res.status(503).json({ error: "Canvas triggers are not ready" });
			return;
		}
		const id = String(req.params.triggerId || "");
		if (!TRIGGER_ID.test(id)) {
			res.status(401).json({ error: "unauthorized" });
			return;
		}
		const source = runner.store.get(id);
		if (!source || source.kind !== "webhook" || !source.hook) {
			res.status(401).json({ error: "unauthorized" });
			return;
		}
		const token = canvasHookToken(req);
		if (!token || !secureCompareTokens(canvasTriggerTokenHash(token), source.hook.tokenHash)) {
			res.status(401).json({ error: "unauthorized" });
			return;
		}
		if (!source.enabled) {
			res.status(404).json({ error: "Canvas trigger not found" });
			return;
		}
		if (req.method !== source.hook.method) {
			res.status(405).json({ error: "Canvas webhook method not allowed" });
			return;
		}
		const payload = canvasHookPayload(req);
		if (!payload) {
			res.status(400).json({ error: "Canvas webhook payload must be a JSON object or query" });
			return;
		}
		const eventId =
			typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].slice(0, 300) : undefined;
		const fingerprint = createHash("sha256")
			.update(JSON.stringify({ method: req.method, path: req.path, data: payload.data, text: payload.text }))
			.digest("hex");
		const input: CanvasRunInput = {
			source: "webhook",
			triggerId: source.id,
			dedupeKey: `webhook:${eventId || fingerprint}`,
			at: Date.now(),
			text: payload.text,
			data: payload.data,
			...(eventId ? { eventId } : {}),
		};
		const result = await runner.start(source, input);
		if (result.duplicate) {
			res.status(200).json({ duplicate: true, ...(result.runId ? { runId: result.runId } : {}) });
			return;
		}
		if (result.dropped) {
			res.status(429).json({ error: "Canvas trigger queue is full or cooling down" });
			return;
		}
		if (result.error) {
			res.status(400).json({ error: result.error });
			return;
		}
		res.status(202).json({ queued: result.queued === true, ...(result.runId ? { runId: result.runId } : {}) });
	};
	app.get("/api/canvas/hooks/:triggerId", handler);
	app.post("/api/canvas/hooks/:triggerId", handler);
}

function canvasHookToken(req: Request): string | undefined {
	const bearer = req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7) : undefined;
	const query = typeof req.query.token === "string" ? req.query.token : undefined;
	const header = typeof req.headers["x-webhook-token"] === "string" ? req.headers["x-webhook-token"] : undefined;
	const body = typeof req.body?.token === "string" ? req.body.token : undefined;
	return query ?? bearer ?? header ?? body;
}

function canvasHookPayload(req: Request): { text: string; data: Record<string, string | number | boolean> } | null {
	const raw = req.method === "POST" ? req.body : req.query;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const sanitized = Object.fromEntries(Object.entries(raw).filter(([key]) => key !== "token"));
	const data: Record<string, string | number | boolean> = {};
	for (const [key, value] of Object.entries(sanitized)) {
		if (key.length > 128 || Object.keys(data).length >= 64) continue;
		if (typeof value === "string") data[key] = value.slice(0, 2000);
		else if (typeof value === "number" && Number.isFinite(value)) data[key] = value;
		else if (typeof value === "boolean") data[key] = value;
	}
	if (Object.entries(sanitized).some(([, value]) => value && typeof value === "object"))
		data.payload = JSON.stringify(sanitized).slice(0, 2000);
	const explicit = typeof raw.text === "string" ? raw.text : typeof raw.message === "string" ? raw.message : undefined;
	const text = (explicit ?? JSON.stringify(sanitized)).slice(0, 8000);
	return { text, data };
}
