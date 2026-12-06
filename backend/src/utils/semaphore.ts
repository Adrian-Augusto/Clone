/** Limita operações simultâneas; `tryAcquire` nunca bloqueia (para devolver "servidor ocupado"). */
export class Semaphore {
  private active = 0;
  constructor(private readonly max: number) {}

  tryAcquire(): boolean {
    if (this.active >= this.max) return false;
    this.active++;
    return true;
  }

  release(): void {
    if (this.active > 0) this.active--;
  }

  get inUse(): number {
    return this.active;
  }
}
