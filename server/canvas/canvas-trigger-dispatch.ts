import type { ClientMessage, ServerMessage } from "../protocol.js";
import { canvasErrorMessage } from "./canvas-runtime-messages.js";
import type { CanvasTriggerRunner } from "./canvas-triggers.js";
import { toCanvasTriggerView, type CanvasTriggerStore } from "./canvas-trigger-store.js";

export interface CanvasTriggerDispatchOptions {
	store: CanvasTriggerStore;
	runner: CanvasTriggerRunner;
	broadcast: (message: ServerMessage) => void;
}

export function handleCanvasTriggerMessage(
	msg: ClientMessage,
	send: (message: ServerMessage) => void,
	opts: CanvasTriggerDispatchOptions,
): boolean {
	if (!msg.type.startsWith("canvas_trigger_")) return false;
	const requestId = "requestId" in msg && typeof msg.requestId === "string" ? msg.requestId : "";
	const reply = (
		message: Omit<Extract<ServerMessage, { type: "canvas_trigger_result" }>, "requestId" | "type">,
	): void => {
		send({ type: "canvas_trigger_result", requestId, ...message });
	};
	const state = (): void => opts.broadcast({ type: "canvas_trigger_state", triggers: opts.store.listViews() });
	const run = (operation: Promise<unknown>): void => {
		void operation
			.then(() => {
				state();
				if (msg.type === "canvas_trigger_delete") reply({ ok: true });
			})
			.catch((error) => {
				reply({
					ok: false,
					error: error instanceof Error ? error.message : String(error),
					messageI18n: canvasErrorMessage(error),
				});
			});
	};
	switch (msg.type) {
		case "canvas_trigger_list": {
			const triggers = opts.store.listViews(msg.graphId);
			reply({ ok: true, triggers });
			state();
			return true;
		}
		case "canvas_trigger_save": {
			run(
				opts.store.save(msg.trigger).then(({ source, token }) => {
					reply({ ok: true, trigger: toCanvasTriggerView(source), ...(token ? { token } : {}) });
				}),
			);
			return true;
		}
		case "canvas_trigger_toggle": {
			run(
				opts.store.toggle(msg.id, msg.enabled).then((source) => {
					reply({ ok: true, trigger: toCanvasTriggerView(source) });
				}),
			);
			return true;
		}
		case "canvas_trigger_delete": {
			run(opts.store.remove(msg.id));
			return true;
		}
		case "canvas_trigger_regenerate_token": {
			run(
				opts.store.regenerateToken(msg.id).then(({ source, token }) => {
					reply({ ok: true, trigger: toCanvasTriggerView(source), token });
				}),
			);
			return true;
		}
		case "canvas_trigger_run": {
			run(
				opts.runner.runNow(msg.id).then((result) => {
					if (result.error) throw new Error(result.error);
					reply({
						ok: true,
						...(result.runId ? { runId: result.runId } : {}),
						...(result.queued ? { queued: true } : {}),
						...(result.duplicate ? { duplicate: true } : {}),
					});
				}),
			);
			return true;
		}
	}
	return true;
}
