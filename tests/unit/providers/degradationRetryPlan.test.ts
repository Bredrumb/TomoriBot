import { describe, expect, it, spyOn } from "bun:test";
import { createDegradationQueue } from "@/providers/utils/paramDegradation";
import { invalidateConnectionParameters } from "@/utils/cache/rejectedParameterCache";

const scope = {
  provider: "custom",
  model: "fixture",
  endpoint: "https://example.invalid/v1/chat/completions",
  connectionId: 81,
  apiKey: "test-key",
  mandatoryKeys: new Set(["model", "messages", "stream"]),
};
const body = {
  model: scope.model,
  messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }],
  stream: true,
  stream_options: { include_usage: true },
  tools: [{ type: "function", function: { name: "fixture" } }],
  temperature: 0.8,
  top_k: 20,
  top_p: 0.9,
};
const rejection = { statusCode: 400, message: "Unknown parameter: 'top_k'. Did you mean 'top_p'?" };

describe("shared degradation retry planning", () => {
  it("retries a rejected custom effort value without disabling other levels", () => {
    const request = { ...body, reasoning_effort: "none" };
    const { attempts, planRetry, commit } = createDegradationQueue(request, scope);
    const error = {
      statusCode: 400,
      message: JSON.stringify({ error: { message: "`reasoning_effort` must be one of `low`, `medium`, or `high`" } }),
    };
    expect(planRetry(0, error)).not.toBeNull();
    expect(attempts[1].body).toEqual(body);
    expect(planRetry(1, error)).toBeNull();
    commit(attempts[1].body);
    const supported = { ...body, reasoning_effort: "medium" };
    expect(createDegradationQueue(supported, scope).attempts[0].body).toEqual(supported);
  });

  it("drops only the rejected context option from an array-wrapped endpoint error", () => {
    const request = { ...body, options: { num_ctx: 8192 }, max_context_length: 8192 };
    const { attempts, planRetry } = createDegradationQueue(request, scope);
    const message = JSON.stringify([
      { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "options": Cannot find field.' } },
    ]);
    expect(planRetry(0, { statusCode: 400, message })).not.toBeNull();
    expect(attempts[1].body).toEqual({ ...body, max_context_length: 8192 });
  });

  it("keeps targeted removals across generic probes and replaces stale probes on a new rejection", () => {
    const { planRetry, attempts } = createDegradationQueue(body, scope);
    expect(planRetry(0, rejection)).not.toBeNull();
    expect(attempts[1].body).toHaveProperty("top_p");
    expect(planRetry(1, { statusCode: 400, message: "Bad request" })).not.toBeNull();
    expect(attempts[2].body).not.toHaveProperty("stream_options");
    expect(planRetry(2, { statusCode: null, message: "temperature cannot be used with this model" })).not.toBeNull();
    let index = 3;
    while (planRetry(index, { statusCode: 400, message: "Bad request" })) index++;
    for (const attempt of attempts.slice(1)) {
      expect(attempt.body).not.toHaveProperty("top_k");
      expect(attempt.body.tools).toBe(body.tools);
      expect(attempt.body.messages).toBe(body.messages);
    }
    for (const attempt of attempts.slice(3)) expect(attempt.body).not.toHaveProperty("temperature");
  });

  it("only removes explicitly rejected media and tools for the current stream", () => {
    const { planRetry, attempts, commit } = createDegradationQueue(body, scope);
    expect(planRetry(0, { statusCode: 500, message: "multimodal is not enabled" })).not.toBeNull();
    expect(attempts[1].body.messages).not.toBe(body.messages);
    expect(attempts[1].body.tools).toBe(body.tools);
    expect(planRetry(1, { statusCode: 400, message: "Unsupported parameter: tools" })).not.toBeNull();
    expect(attempts[2].body).not.toHaveProperty("tools");
    expect(attempts[2].body.messages).toBe(attempts[1].body.messages);
    commit(attempts[2].body);
    expect(createDegradationQueue(body, scope).attempts[0].body).toEqual(body);
  });

  it("does not learn a reasoning override when only the tool-free retry succeeds", () => {
    const request = { ...body, reasoning_effort: "xhigh" };
    const { attempts, planRetry, commit } = createDegradationQueue(request, scope);
    expect(
      planRetry(0, { statusCode: 422, message: "Function tools with reasoning_effort are not supported" }),
    ).not.toBeNull();
    expect(attempts[1].body).toEqual({ ...request, reasoning_effort: "none" });
    expect(createDegradationQueue(request, scope).attempts[0].body).toEqual(request);
    expect(planRetry(1, { statusCode: 400, message: "Unsupported parameter: tools" })).not.toBeNull();
    expect(attempts[2].body).not.toHaveProperty("tools");
    commit(attempts[2].body);
    expect(createDegradationQueue(request, scope).attempts[0].body).toEqual(request);
  });

  it("restores the original output limit when a backend rejects a cached replacement", () => {
    const request = { ...body, max_tokens: 512 };
    const first = createDegradationQueue(request, scope);
    expect(
      first.planRetry(0, {
        statusCode: 400,
        message: "Unsupported parameter: max_tokens. Use max_completion_tokens instead.",
      }),
    ).not.toBeNull();
    first.commit(first.attempts[1].body);
    const next = createDegradationQueue(request, scope);
    expect(next.attempts[0].body.max_completion_tokens).toBe(512);
    expect(next.planRetry(0, { statusCode: 400, message: "Unknown parameter: max_completion_tokens" })).not.toBeNull();
    expect(next.attempts[1].body).toEqual(request);
    next.commit(next.attempts[1].body);
    expect(createDegradationQueue(request, scope).attempts[0].body).toEqual(request);
  });

  it("never learns generic probes, invalid values, or a retry without accepted output", () => {
    for (const message of ["Bad request", "top_k must be a positive integer"]) {
      const { planRetry, attempts, commit } = createDegradationQueue(body, scope);
      expect(planRetry(0, { statusCode: 400, message })).not.toBeNull();
      commit(attempts[1].body);
      expect(createDegradationQueue(body, scope).attempts[0].body).toEqual(body);
    }
    const { planRetry } = createDegradationQueue(body, scope);
    expect(planRetry(0, rejection)).not.toBeNull();
    expect(planRetry(1, { statusCode: 429, message: "rate limited" })).toBeNull();
    expect(createDegradationQueue(body, scope).attempts[0].body).toEqual(body);
  });

  it("scopes learned fields to a connection, model, credential and endpoint until expiry or edit", () => {
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now);
    const learn = () => {
      const { planRetry, attempts, commit } = createDegradationQueue(body, scope);
      expect(planRetry(0, rejection)).not.toBeNull();
      commit(attempts[1].body);
    };
    try {
      learn();
      expect(createDegradationQueue(body, scope).attempts[0].body).not.toHaveProperty("top_k");
      for (const override of [
        { provider: "nvidia" },
        { connectionId: 82 },
        { model: "other" },
        { apiKey: "another-key" },
        { endpoint: "https://example.invalid/v2/chat/completions" },
      ]) {
        const options = { ...scope, ...override };
        expect(createDegradationQueue({ ...body, model: options.model }, options).attempts[0].body).toHaveProperty(
          "top_k",
        );
      }
      invalidateConnectionParameters(scope.connectionId);
      expect(createDegradationQueue(body, scope).attempts[0].body).toEqual(body);
      learn();
      clock.mockReturnValue(now + 60 * 60_000);
      expect(createDegradationQueue(body, scope).attempts[0].body).toEqual(body);
    } finally {
      invalidateConnectionParameters(scope.connectionId);
      clock.mockRestore();
    }
  });
});
