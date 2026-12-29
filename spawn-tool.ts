// A tool that spawns a subagent and retries once with the fallback model when the native spawn refuses the primary
// model. It delegates to the native spawn tool through `executeTool`; it does not reimplement spawning.

import type { Context } from "@earendil-works/pi-roam/v1";
import { arr, bool, defineFacet, map, obj, oneOf, opt, str, unknown } from "@earendil-works/pi-roam/v1";
import { defineExtension, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { answered, defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { rosterPlugin } from "./plugin.ts";

/** The native subagent tool this wrapper delegates to. */
const NATIVE_SPAWN = "pi__subagents__tools__spawn";
const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** The wrapper's arguments: native spawn's, with model selectors as strings and a fallback. */
const Args = obj({
	name: str({ min: 1, max: 200 }),
	task: str({ min: 1 }),
	model: opt(str()),
	fallbackModel: opt(str()),
	thinking: opt(oneOf(...THINKING)),
	context: opt(oneOf("fresh", "fork")),
	tools: opt(arr(str())),
	wait: opt(bool()),
	once: opt(bool()),
});

/** `provider/model` as native spawn's model choice; the thinking level defaults to medium. */
export function choice(
	selector: string,
	thinking: string | undefined,
	models: {
		getProvider(id: string): { readonly id: string } | undefined;
		getProviders(): readonly { readonly id: string; readonly name: string }[];
		getModels(): readonly { readonly id: string; readonly provider: string }[];
	},
): {
	provider: string;
	model: string;
	thinking: string;
} {
	const slash = selector.indexOf("/");
	if (slash <= 0 || slash === selector.length - 1) throw new Error(`model must be provider/model: ${selector}`);
	const named = selector.slice(0, slash);
	const modelId = selector.slice(slash + 1);
	// A role file or config names the provider; native spawn stores the provider thing's id. A display name is matched
	// directly, else by the only provider offering that model id.
	const direct = models.getProvider(named);
	const byName = models.getProviders().find((item) => item.name === named);
	const inferred = unambiguous(
		models
			.getModels()
			.filter((item) => item.id === modelId)
			.map((item) => item.provider),
	);
	const provider = direct?.id ?? byName?.id ?? inferred;
	return {
		provider: provider ?? named,
		model: modelId,
		thinking: thinking ?? "medium",
	};
}

/** The one id in `ids`, else undefined. */
function unambiguous(ids: readonly string[]): string | undefined {
	const unique = [...new Set(ids)];
	return unique.length === 1 ? unique[0] : undefined;
}

/** Whether a failed native spawn failed because the model was refused, which is safe to retry. */
export function refused(result: {
	readonly isError: boolean;
	readonly diagnostics: readonly { readonly message?: string }[];
}): boolean {
	if (!result.isError) return false;
	const text = result.diagnostics.map((item) => item.message ?? "").join(" ");
	return /not offered|isn't available|is not available|model .* unavailable/i.test(text);
}

/** The wrapper: the primary spawn, then one retry with the fallback if the model was refused. */
function spawnWithFallback() {
	return defineTool({
		name: "roster_spawn_with_fallback",
		description:
			"Spawns a subagent with the native subagent tool. If Pi refuses the model as not offered, retries once with fallbackModel. Answers what native spawn answered.",
		parameters: Args,
		structuredOutputSchema: map(unknown()),
		direct: true,
		scope: "main",
		execute: async (args, api: ToolExecutionApi, context: Context) => {
			const { model, fallbackModel, thinking, ...rest } = args;
			const native = {
				...rest,
				...(rest.tools === undefined ? {} : { tools: [...rest.tools] }),
				...(model === undefined ? {} : { model: choice(model, thinking, api.models) }),
			} as unknown as never;
			let result = await api.executeTool(NATIVE_SPAWN, native, context, { wait: true });
			let retried = false;
			if (refused(result) && fallbackModel !== undefined) {
				retried = true;
				const fallback = {
					...rest,
					...(rest.tools === undefined ? {} : { tools: [...rest.tools] }),
					model: choice(fallbackModel, thinking, api.models),
				} as unknown as never;
				result = await api.executeTool(NATIVE_SPAWN, fallback, context, { wait: true });
			}
			const value = result.structuredOutput;
			const diagnostics = result.diagnostics
				.map((item) => item.message ?? "")
				.filter((message) => message !== "")
				.join("; ");
			const body =
				typeof value === "object" && value !== null && !Array.isArray(value)
					? { ...value, retried }
					: {
							...(value === undefined ? {} : { value }),
							...(diagnostics === "" ? {} : { error: diagnostics }),
							...(result.isError ? { isError: true as const } : {}),
							retried,
						};
			return answered(body as never);
		},
	});
}

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [defineExtension({ name: rosterPlugin.id("spawn"), tools: [spawnWithFallback()] })]);
});
