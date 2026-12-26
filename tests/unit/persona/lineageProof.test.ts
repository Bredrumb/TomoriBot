import { describe, expect, it } from "bun:test";
import { signLineageProof, verifyLineageProof } from "@/utils/persona/lineageProof";

const lineageId = 10_153;
const signingKey = { version: 2, key: "test-lineage-signing-key-version-two" };
const keys = {
  hasVersion: (version: number) => version === signingKey.version,
  getKey(version: number) {
    if (!this.hasVersion(version)) throw new Error("Unknown version");
    return signingKey.key;
  },
};

describe("persona lineage proofs", () => {
  it("binds a proof to its lineage and deployment key", () => {
    const proof = signLineageProof(lineageId, signingKey);
    expect(proof).toBe("v2.YGnnZTkA7j_IngQYUusRd7bg1zDjUk9kJ_hdtol3SHE");
    expect(verifyLineageProof(lineageId, proof, keys)).toBe(true);
    expect(verifyLineageProof(lineageId + 1, proof, keys)).toBe(false);
    const foreignProof = signLineageProof(lineageId, { ...signingKey, key: "test-other-deployment-signing-key" });
    expect(verifyLineageProof(lineageId, foreignProof, keys)).toBe(false);
    const changed = proof.slice(0, -1) + (proof.endsWith("A") ? "B" : "A");
    expect(verifyLineageProof(lineageId, changed, keys)).toBe(false);
  });

  it("treats missing, malformed and unknown versions as unsigned", () => {
    const proof = signLineageProof(lineageId, signingKey);
    for (const candidate of [
      undefined,
      "",
      "invalid",
      proof.slice(1),
      proof.slice(0, -1),
      `${proof}=`,
      proof.replace("v2.", "v02."),
      proof.replace("v2.", "v0."),
      proof.replace("v2.", "v3."),
    ]) {
      expect(verifyLineageProof(lineageId, candidate, keys)).toBe(false);
    }
  });
});
