import { afterEach, expect, it, mock, spyOn } from "bun:test";
import { NovelaiProvider } from "@/providers/novelai/novelaiProvider";
import { log } from "@/utils/misc/logger";
import { stubGlobalFetch } from "../../helpers/fetchStub";

afterEach(() => mock.restore());

it("rejects a malformed NovelAI key locally and records it as invalid input", async () => {
  const fetchSpy = stubGlobalFetch(() => Response.json({}));
  const metric = spyOn(log, "metric").mockImplementation(() => {});
  const persistError = spyOn(log, "error").mockResolvedValue(undefined);
  const provider = new NovelaiProvider();

  for (const key of ["fixture-key\ncontinued", "fixture-key\u200b", "fixture-key\r\n", "short"]) {
    const result = await provider.validateApiKey(key);
    expect(result).toMatchObject({ valid: false, error: { type: "api_error", code: "400", retryable: false } });
  }

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(persistError).not.toHaveBeenCalled();
  expect(metric).toHaveBeenCalledWith(
    "provider_failure",
    expect.objectContaining({ provider: "novelai", errorCode: "400" }),
  );
});

it("validates a usable key and preserves redacted HTTP and transport failures", async () => {
  const key = "fixture-novelai-test-token";
  const fetchSpy = stubGlobalFetch((_input, init) => {
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${key}`);
    return Response.json({});
  });
  spyOn(log, "error").mockResolvedValue(undefined);
  const provider = new NovelaiProvider();

  expect(await provider.validateApiKey(key)).toEqual({ valid: true });

  fetchSpy.mockResolvedValueOnce(new Response(`Rejected credential ${key}`, { status: 401 }));
  const refused = await provider.validateApiKey(key);
  expect(refused).toMatchObject({ valid: false, error: { type: "api_error", code: "401" } });
  expect(refused.error?.message).toContain("[REDACTED]");
  expect(refused.error?.message).not.toContain(key);

  fetchSpy.mockRejectedValueOnce(new Error(`Unexpected fetch failure for ${key}`));
  const failed = await provider.validateApiKey(key);
  expect(failed).toMatchObject({ valid: false, error: { type: "api_error" } });
  expect(failed.error?.code).not.toBe("408");
  expect(failed.error?.message).not.toContain(key);
});
