/** Alerts to a Telegram/Discord-compatible webhook (brief §5.3). Without a webhook they go to the log. Deduplicated per hour. */
export class Alerts {
  private sent = new Map<string, number>();
  constructor(
    private readonly webhook: string,
    private readonly log: (m: string) => void,
  ) {}

  async fire(key: string, text: string) {
    const now = Date.now();
    if ((this.sent.get(key) ?? 0) > now - 3_600_000) return;
    this.sent.set(key, now);
    this.log(`ALERT ${key}: ${text}`);
    if (!this.webhook) return;
    try {
      await fetch(this.webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Discord uses `content`, Telegram bot relays commonly accept `text`
        body: JSON.stringify({ content: `[kyma] ${text}`, text: `[kyma] ${text}` }),
      });
    } catch (e) {
      this.log(`alert webhook failed: ${(e as Error).message}`);
    }
  }
}
