import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { log } from "@/utils/misc/logger";
import { classifyTurnCompletion } from "@/utils/voice/turnCompletion";
import { createTurnModelClient } from "@/utils/voice/turnModelClient";
import { useEnvSandbox } from "../../../helpers/env";
import { stallUntilAborted, stubGlobalFetch } from "../../../helpers/fetchStub";

const baseUrl = "http://127.0.0.1:8023";
const guildId = "111111111111111111";
const pcm = Buffer.alloc(160 * 16 * 2);
useEnvSandbox(["VOICE_TURN_DETECTOR_BASE_URL"]);
afterEach(() => mock.restore());

test("posts raw PCM to the configured turn endpoint", async () => {
  process.env.VOICE_TURN_DETECTOR_BASE_URL = baseUrl;
  const fetch = stubGlobalFetch(() => Response.json({ probability: 0.75, model: "fixture-turn-model" }));
  const score = await createTurnModelClient(guildId)?.(
    async () => pcm,
    performance.now(),
    new AbortController().signal,
  );
  expect(score?.probability).toBe(0.75);
  expect(score?.model).toBe("fixture-turn-model");
  const [url, request] = fetch.mock.calls[0];
  expect(String(url)).toBe(`${baseUrl}/v1/turn`);
  expect(request?.method).toBe("POST");
  expect(new Headers(request?.headers).get("content-type")).toBe("application/octet-stream");
  expect(request?.body).toEqual(pcm);
  expect(request?.redirect).toBe("error");
});

test("a timeout, HTTP error and invalid responses keep the text hold and warn once per call", async () => {
  process.env.VOICE_TURN_DETECTOR_BASE_URL = baseUrl;
  const fetch = stubGlobalFetch((_url, init) => stallUntilAborted(init?.signal));
  const warn = spyOn(log, "warn").mockImplementation(() => {});
  const client = createTurnModelClient(guildId);
  const signal = new AbortController().signal;
  const score = () => client?.(async () => pcm, performance.now(), signal);
  const text = "I found it.";
  const expectTextHold = (response: Awaited<ReturnType<typeof score>>) => {
    expect(response).toBeUndefined();
    expect(classifyTurnCompletion(text, text, undefined, undefined, response?.probability)).toMatchObject({
      holdClass: "neutral",
      holdMs: 700,
    });
  };
  expectTextHold(await score());
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  for (const response of [
    new Response(null, { status: 503 }),
    new Response("not json"),
    new Response('{"probability":1e400}'),
    Response.json({ probability: "0.5" }),
    Response.json({ probability: 1.01 }),
    Response.json({ probability: -0.01 }),
  ]) {
    fetch.mockResolvedValueOnce(response);
    expectTextHold(await score());
  }
  expect(warn).toHaveBeenCalledTimes(1);
});

test("an unset turn detector leaves the request disabled", async () => {
  delete process.env.VOICE_TURN_DETECTOR_BASE_URL;
  const fetch = stubGlobalFetch(() => Response.json({ probability: 0.75 }));
  const buildAudio = mock(async () => pcm);
  await createTurnModelClient(guildId)?.(buildAudio, performance.now(), new AbortController().signal);
  expect(fetch).not.toHaveBeenCalled();
  expect(buildAudio).not.toHaveBeenCalled();
});
