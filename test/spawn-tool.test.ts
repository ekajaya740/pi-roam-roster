import assert from "node:assert/strict";
import { test } from "node:test";
import { choice, refused } from "../spawn-tool.ts";

const models = {
	getProvider: () => undefined,
	getProviders: () => [{ id: "uuid", name: "Compatible endpoint" }],
	getModels: () => [
		{ id: "deepseek", provider: "uuid" },
		{ id: "other", provider: "uuid" },
	],
};

test("a provider display name resolves to the provider id", () => {
	assert.deepEqual(choice("console-ollama-cloud/deepseek", "high", models), {
		provider: "uuid",
		model: "deepseek",
		thinking: "high",
	});
});

test("a named provider resolves directly", () => {
	const direct = {
		getProvider: (id: string) => (id === "acme" ? { id: "acme" } : undefined),
		getProviders: () => [],
		getModels: () => [],
	};
	assert.equal(choice("acme/model", undefined, direct).provider, "acme");
});

test("a model offered by exactly one provider resolves that provider", () => {
	const inferred = {
		getProvider: () => undefined,
		getProviders: () => [],
		getModels: () => [{ id: "unique", provider: "only" }],
	};
	assert.equal(choice("name/unique", undefined, inferred).provider, "only");
});

test("only a model refusal is retryable", () => {
	assert.equal(refused({ isError: true, diagnostics: [{ message: "model x is not offered to session y" }] }), true);
	assert.equal(refused({ isError: false, diagnostics: [{ message: "model x is not offered" }] }), false);
	assert.equal(refused({ isError: true, diagnostics: [{ message: "the task was not sent" }] }), false);
});
