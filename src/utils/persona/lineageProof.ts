import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { keyManager } from "@/utils/security/keyManager";

const LINEAGE_PROOF_INFO = "tomoribot persona lineage proof";
const COMPLETE_LINEAGE_PROOF = /^v([1-9]\d*)\.([A-Za-z0-9_-]{43})$/;

function currentSigningKey() {
  // The standalone persona backup loads the environment without running bot startup.
  if (keyManager.getAvailableVersions().length === 0) keyManager.initialize();
  return { version: keyManager.getCurrentVersion(), key: keyManager.getCurrentKey() };
}

function lineageMac(claim: string, key: string): string {
  const signingKey = Buffer.from(hkdfSync("sha256", key, "", LINEAGE_PROOF_INFO, 32));
  return createHmac("sha256", signingKey).update(claim).digest("base64url");
}

export function signLineageProof(lineageId: number, { version, key } = currentSigningKey()): string {
  return `v${version}.${lineageMac(String(lineageId), key)}`;
}

export function verifyLineageProof(
  lineageId: number,
  proof: string | undefined,
  keys: Pick<typeof keyManager, "hasVersion" | "getKey"> = keyManager,
): boolean {
  if (!proof) return false;
  const match = COMPLETE_LINEAGE_PROOF.exec(proof);
  if (!match) return false;
  const version = Number(match[1]);
  if (!keys.hasVersion(version)) return false;
  const expected = lineageMac(String(lineageId), keys.getKey(version));
  return timingSafeEqual(Buffer.from(match[2]), Buffer.from(expected));
}
