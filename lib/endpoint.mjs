// The approved model endpoint rule shared by `vaiva doctor` and `vaiva-dev capture` (NFR-005, A-47):
// Bedrock in an eu-* region or Vertex in a europe-* region; no direct API key or custom base URL.
export function modelEndpoint(env) {
  if (env.ANTHROPIC_BASE_URL) return { ok: false, why: "ANTHROPIC_BASE_URL points at an unapproved endpoint; use Bedrock in an EU region (eu-*)" };
  if (env.CLAUDE_CODE_USE_BEDROCK === "1") {
    if (/^eu-/.test(env.AWS_REGION ?? env.AWS_DEFAULT_REGION ?? "")) return { ok: true, endpoint: `bedrock:${env.AWS_REGION ?? env.AWS_DEFAULT_REGION}` };
    return { ok: false, why: "Bedrock must use an EU region: set AWS_REGION=eu-north-1 (or another eu-* region)" };
  }
  if (env.CLAUDE_CODE_USE_VERTEX === "1") {
    if (/^europe-/.test(env.CLOUD_ML_REGION ?? "")) return { ok: true, endpoint: `vertex:${env.CLOUD_ML_REGION}` };
    return { ok: false, why: "Vertex AI must use a europe-* region: set CLOUD_ML_REGION=europe-west4" };
  }
  return { ok: false, why: "No approved EU-region endpoint: set CLAUDE_CODE_USE_BEDROCK=1 and AWS_REGION=eu-north-1 (a direct API key is not allowed)" };
}
