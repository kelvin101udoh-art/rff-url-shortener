import { describe, expect, it } from "vitest";
import { signWebhookPayload } from "../services/webhook";

describe("Webhook HMAC-SHA256 Signing", () => {
  it("produces deterministic sha256 signatures and detects tampering", () => {
    const body = JSON.stringify({ event: "link.clicked", slug: "promo" });
    const sig1 = signWebhookPayload(body, "super-secret");
    const sig2 = signWebhookPayload(body, "super-secret");
    const tampered = signWebhookPayload(body + " ", "super-secret");

    expect(sig1).toMatch(/^sha256=[a-f0-9]{64}$/);
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(tampered);
  });
});
