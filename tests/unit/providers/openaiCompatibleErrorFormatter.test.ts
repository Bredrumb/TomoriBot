import { beforeAll, describe, expect, it } from "bun:test";
import {
  createOpenAICompatibleErrorDescription,
  createOpenAICompatibleHttpError,
  normalizeOpenAICompatibleProviderError,
} from "@/providers/openaiCompatible/openaiCompatibleErrorFormatter";
import { resolveProviderErrorPresentation } from "@/utils/provider/providerErrorPresentation";
import { isOperatorActionableProviderError } from "@/utils/provider/providerErrorClassification";
import { RemoteUrlPolicyError } from "@/utils/security/userRemoteFetch";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";

describe("openAI-compatible provider error formatting", () => {
  beforeAll(async () => {
    await initializeLocalizer();
  });

  it("distinguishes a degraded NVIDIA function from invalid function arguments on HTTP 400", () => {
    const options = { errorMessagePrefix: "NVIDIA API error" };
    const detail = "Function id 'example': DEGRADED function cannot be invoked";
    const failure = createOpenAICompatibleHttpError(400, "Bad Request", JSON.stringify({ detail }));
    const error = normalizeOpenAICompatibleProviderError(failure, options);

    expect(error).toMatchObject({ code: "400", type: "provider_overloaded", retryable: true });
    expect(isOperatorActionableProviderError(error)).toBe(false);
    const description = createOpenAICompatibleErrorDescription(error, "en-US", {
      localeNamespace: "genai.nvidia",
      fallbackMessage: "",
    });
    expect(description).toContain(localizedCopy("en-US", "genai.stream.provider_overloaded_description"));
    expect(description).not.toContain(detail);

    const badInput = normalizeOpenAICompatibleProviderError(new Error("HTTP 400: Invalid function arguments"), options);
    expect(badInput).toMatchObject({ code: "400", type: "api_error", retryable: false });
    expect(isOperatorActionableProviderError(badInput)).toBe(true);
  });

  it("extracts FastAPI detail text from HTTP errors", () => {
    const error = createOpenAICompatibleHttpError(
      400,
      "Bad Request",
      '{"detail":"Unsupported model `Deepseek` for provider `DeepSeek`. Supported IDs: `deepseek-auto`."}',
    );

    expect(error.message).toBe(
      "HTTP 400: Unsupported model `Deepseek` for provider `DeepSeek`. Supported IDs: `deepseek-auto`.",
    );
  });

  it("classifies unsupported-model errors as non-retryable model errors without upstream text", () => {
    const rawError = new Error(
      "HTTP 400: Unsupported model `Deepseek` for provider `DeepSeek`. Supported IDs: `deepseek-auto`.",
    );
    const providerError = normalizeOpenAICompatibleProviderError(rawError, {
      errorMessagePrefix: "Custom endpoint error",
    });

    expect(providerError.type).toBe("model_error");
    expect(providerError.code).toBe("400_model");
    expect(providerError.retryable).toBe(false);

    const description = createOpenAICompatibleErrorDescription(providerError, "en-US", {
      localeNamespace: "genai.custom",
      fallbackMessage: "Custom endpoint failed.",
    });

    expect(description).toContain(localizedCopy("en-US", "genai.stream.model_error_description"));
    expect(description).not.toContain("Deepseek");
  });

  it("shows context length guidance when a custom endpoint says the prompt exceeds available context", () => {
    const rawError = createOpenAICompatibleHttpError(
      400,
      "Bad Request",
      JSON.stringify({
        error: { message: "the prompt is longer than the context length currently available to the model" },
      }),
    );
    const error = normalizeOpenAICompatibleProviderError(rawError, { errorMessagePrefix: "Custom endpoint error" });

    for (const textCredentialSource of ["personal", "server"] as const) {
      const presentation = resolveProviderErrorPresentation(error, "custom", {
        textCredentialSource,
        tomoriState: { fallback_chain: [], fallback_llms: [] },
      });
      expect(presentation.titleKey).toBe("genai.stream.context_length_title");
      expect(presentation.tipKeys).toContain("genai.tips.shorten_message");
    }
    expect(isOperatorActionableProviderError(error)).toBe(false);
  });

  it("explains withheld redirect credentials without echoing the destination origin", () => {
    const error = normalizeOpenAICompatibleProviderError(
      new RemoteUrlPolicyError(
        "Credentials were not forwarded to 'https://private-gateway.example'.",
        "private-gateway.example",
        "REDIRECT_CREDENTIALS_WITHHELD",
      ),
      { errorMessagePrefix: "Custom provider" },
    );

    const description = createOpenAICompatibleErrorDescription(error, "en-US", {
      localeNamespace: "genai.custom",
      fallbackMessage: "Fallback should not be needed",
    });

    expect(error.retryable).toBe(false);
    expect(description).toContain(localizedCopy("en-US", "genai.custom.REDIRECT_CREDENTIALS_WITHHELD_default_message"));
    expect(description).not.toContain("private-gateway.example");
  });

  it("explains a private-network refusal instead of reporting an unknown error", () => {
    for (const failureCode of ["PRODUCTION_LOCALHOST_FORBIDDEN", "PRODUCTION_BLOCKED_ADDRESS"] as const) {
      const error = normalizeOpenAICompatibleProviderError(
        new RemoteUrlPolicyError("ALLOW_PRIVATE_NETWORK does not list localhost:5001.", "localhost", failureCode),
        { errorMessagePrefix: "Custom endpoint error" },
      );

      expect(error.code).toBe("PRIVATE_NETWORK_BLOCKED");
      expect(error.retryable).toBe(false);
      expect(error.message).toContain("ALLOW_PRIVATE_NETWORK");

      const description = createOpenAICompatibleErrorDescription(error, "en-US", {
        localeNamespace: "genai.custom",
        fallbackMessage: "Fallback should not be needed",
      });
      expect(description).toContain(localizedCopy("en-US", "genai.custom.PRIVATE_NETWORK_BLOCKED_default_message"));
      expect(description).not.toContain("ALLOW_PRIVATE_NETWORK");

      const presentation = resolveProviderErrorPresentation(error, "custom", {
        textCredentialSource: "personal",
        tomoriState: { fallback_chain: [], fallback_llms: [] },
      });
      expect(presentation.titleKey).toBe("genai.stream.endpoint_blocked_title");
      expect(presentation.tipKeys).toContain("genai.tips.endpoint_not_allowed_personal");
      expect(presentation.tipKeys).not.toContain("genai.tips.verify_api_key_personal");
    }
  });

  it("uses generic unknown fallbacks for OpenAI-compatible provider namespaces", () => {
    for (const localeNamespace of ["genai.custom", "genai.deepseek", "genai.zai", "genai.nvidia"]) {
      const description = createOpenAICompatibleErrorDescription(
        {
          type: "api_error",
          message: "Provider returned an unexpected failure",
          code: "599",
          retryable: false,
        },
        "en-US",
        {
          localeNamespace,
          fallbackMessage: "Fallback should not be needed",
        },
      );

      expect(description).toContain(localizedCopy("en-US", `${localeNamespace}.unknown_default_message`));
    }
  });

  it("describes 5xx overloads as overloads for namespaces that define no 5xx strings", () => {
    const cases = [
      { localeNamespace: "genai.deepseek", code: "503" },
      { localeNamespace: "genai.deepseek", code: "500" },
      { localeNamespace: "genai.custom", code: "502" },
      { localeNamespace: "genai.zai", code: "503" },
    ] as const;

    for (const { localeNamespace, code } of cases) {
      const description = createOpenAICompatibleErrorDescription(
        {
          type: "provider_overloaded",
          message: `DeepSeek API error: HTTP ${code}: Service is too busy.`,
          code,
          retryable: true,
        },
        "en-US",
        {
          localeNamespace,
          fallbackMessage: "Fallback should not be needed",
        },
      );

      expect(description).toContain(localizedCopy("en-US", "genai.stream.provider_overloaded_description"));
      expect(description).not.toContain(localizedCopy("en-US", `${localeNamespace}.unknown_default_message`));
    }
  });

  it("prefers a namespace-specific 5xx string over the shared overload fallback", () => {
    const description = createOpenAICompatibleErrorDescription(
      {
        type: "provider_overloaded",
        message: "OpenRouter API error: HTTP 503: upstream overloaded",
        code: "503",
        retryable: true,
      },
      "en-US",
      {
        localeNamespace: "genai.openrouter",
        fallbackMessage: "Fallback should not be needed",
      },
    );

    expect(description).toContain(localizedCopy("en-US", "genai.openrouter.503_default_message"));
  });

  it("uses NVIDIA 500 parameter guidance without repeating the upstream text", () => {
    const description = createOpenAICompatibleErrorDescription(
      {
        type: "provider_overloaded",
        message:
          "NVIDIA API error: HTTP 500: ValueError: The min_p and logit_bias sampling parameters are not yet supported with speculative decoding.",
        code: "500",
        retryable: false,
      },
      "en-US",
      {
        localeNamespace: "genai.nvidia",
        fallbackMessage: "Fallback should not be needed",
      },
    );

    expect(description).toContain(localizedCopy("en-US", "genai.nvidia.500_parameter_default_message"));
    expect(description).not.toContain("speculative decoding");
  });

  it("does not blame a parameter on an opaque NVIDIA 500", () => {
    // Remediation copy is gated on NVIDIA naming a parameter so opaque 500s do not blame an unrelated setting.
    const description = createOpenAICompatibleErrorDescription(
      {
        type: "provider_overloaded",
        message: "NVIDIA API error: HTTP 500: Internal server error (internal_server_error)",
        code: "500",
        retryable: true,
      },
      "en-US",
      {
        localeNamespace: "genai.nvidia",
        fallbackMessage: "Fallback should not be needed",
      },
    );

    expect(description).not.toContain(localizedCopy("en-US", "genai.nvidia.500_parameter_default_message"));
    expect(description).toContain(localizedCopy("en-US", "genai.nvidia.500_default_message"));
    expect(description).not.toContain("internal_server_error");
  });
});
