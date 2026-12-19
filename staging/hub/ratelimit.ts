/** Token bucket: `rate` tokens/sec, burst capacity = rate (min 1). rate <= 0 disables limiting. */
export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(private rate: number, now: number = Date.now()) {
    this.tokens = Math.max(rate, 1);
    this.last = now;
  }
  take(now: number = Date.now()): boolean {
    if (!(this.rate > 0)) return true;
    const cap = Math.max(this.rate, 1);
    this.tokens = Math.min(cap, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
