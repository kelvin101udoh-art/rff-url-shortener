import crypto from "crypto";

export type WebhookEventType = "link.clicked" | "link.cap_reached" | "link.test";

export interface WebhookPayload {
  event: WebhookEventType;
  deliveryId: string;
  timestamp: string;
  data: {
    slug: string;
    destinationUrl: string;
    variant?: "A" | "B";
    clicks?: number;
    maxClicks?: number | null;
  };
}

export function signWebhookPayload(body: string, secret: string): string {
  const digest = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return `sha256=${digest}`;
}

export async function dispatchWebhook(
  webhookUrl: string,
  secret: string | null,
  event: WebhookEventType,
  data: WebhookPayload["data"]
): Promise<{ ok: boolean; status: number | null; deliveryId: string; signature: string | null }> {
  const deliveryId = crypto.randomUUID();
  const payload: WebhookPayload = {
    event,
    deliveryId,
    timestamp: new Date().toISOString(),
    data,
  };
  const body = JSON.stringify(payload);
  const signingSecret = secret || "velo-default-webhook-secret";
  const signature = signWebhookPayload(body, signingSecret);

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Velo-Webhooks/1.0",
        "X-Velo-Event": event,
        "X-Velo-Delivery": deliveryId,
        "X-Velo-Signature": signature,
      },
      body,
      signal: AbortSignal.timeout(3000),
    });
    return { ok: res.ok, status: res.status, deliveryId, signature };
  } catch {
    return { ok: false, status: null, deliveryId, signature };
  }
}
