import { describe, expect, it } from "bun:test";
import { validateRemoteUrl } from "@/utils/security/remoteUrlSecurity";
import { useEnvSandbox } from "../../helpers/env";

const RUN_ENV_NAME = "RUN_ENV";

useEnvSandbox([RUN_ENV_NAME]);

describe("validateRemoteUrl Docker host gateway", () => {
  it("admits the Docker host gateway over HTTP outside production", async () => {
    delete process.env[RUN_ENV_NAME];

    const result = await validateRemoteUrl("http://host.docker.internal:18020/v1");

    // DNS rejection outside Docker proves the protocol guard accepted the alias before resolution.
    expect(result.failureCode).not.toBe("REMOTE_HTTP_FORBIDDEN");
  });

  it("admits the alias through hostname normalization", async () => {
    delete process.env[RUN_ENV_NAME];

    const result = await validateRemoteUrl("http://Host.docker.internal.:18020/v1");

    expect(result.failureCode).not.toBe("REMOTE_HTTP_FORBIDDEN");
  });

  it("keeps refusing other private hostnames over HTTP outside production", async () => {
    delete process.env[RUN_ENV_NAME];

    const result = await validateRemoteUrl("http://192.168.1.50:18020/v1");

    expect(result.valid).toBe(false);
    expect(result.failureCode).toBe("REMOTE_HTTP_FORBIDDEN");
  });

  it("keeps requiring TLS for the Docker host gateway in production", async () => {
    process.env[RUN_ENV_NAME] = "production";

    const result = await validateRemoteUrl("http://host.docker.internal:18020/v1");

    expect(result.valid).toBe(false);
    expect(result.failureCode).toBe("PRODUCTION_HTTPS_REQUIRED");
  });

  it("keeps refusing the Docker host gateway as a localhost target in production", async () => {
    process.env[RUN_ENV_NAME] = "production";

    const result = await validateRemoteUrl("https://host.docker.internal:18020/v1");

    expect(result.valid).toBe(false);
    expect(result.failureCode).toBe("PRODUCTION_LOCALHOST_FORBIDDEN");
  });
});
