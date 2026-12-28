/** 简单的并发/间隔控制队列，避免触发高德/百度的 QPS 限制 */

export class RequestQueue {
  private active = 0;
  private waiting: Array<() => void> = [];
  private lastStart = 0;

  constructor(
    private readonly maxConcurrent = 2,
    private readonly minGapMs = 100,
  ) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const attempt = () => {
        this.active++;
        const wait = Math.max(0, this.lastStart + this.minGapMs - Date.now());
        this.lastStart = Date.now() + wait;
        setTimeout(() => {
          task()
            .then(resolve, reject)
            .finally(() => {
              this.active--;
              this.pump();
            });
        }, wait);
      };
      this.waiting.push(attempt);
      this.pump();
    });
  }

  private pump(): void {
    while (this.active < this.maxConcurrent && this.waiting.length) {
      const next = this.waiting.shift();
      if (next) next();
    }
  }
}
