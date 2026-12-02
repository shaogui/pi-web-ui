import type { Action, ChatState } from "../types";
import { reduceInteractions } from "./interactions";
import { reduceMessages } from "./messages";
import { reducePluginsMarkets } from "./plugins-markets";
import { reduceSessions } from "./sessions";
import { reduceSettingsModels } from "./settings-models";
import { reduceSnapshots } from "./snapshots";
import { reduceTerminalsWorkspace } from "./terminals-workspace";

export { DEFAULT_GOAL } from "./helpers";

const REDUCERS = [
	reduceSnapshots,
	reduceMessages,
	reduceSessions,
	reduceSettingsModels,
	reduceInteractions,
	reducePluginsMarkets,
	reduceTerminalsWorkspace,
];

export function reducer(state: ChatState, action: Action): ChatState {
	for (const sub of REDUCERS) {
		const next = sub(state, action);
		if (next !== undefined) return next;
	}
	return state;
}
