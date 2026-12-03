// Small lifecycle utilities shared by the adapters.

export function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError';
}

export function abortError(message = 'Aborted'): Error {
  return typeof DOMException !== 'undefined' ? new DOMException(message, 'AbortError') : Object.assign(new Error(message), { name: 'AbortError' });
}

export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError();
}

/** Race a promise against an AbortSignal (the underlying work may continue; its result is ignored). */
export function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

/**
 * Collects cleanup callbacks (listeners, observers, GPU resources) and runs them once, in reverse order.
 * dispose() is idempotent so adapters can call it from several paths safely.
 */
export class DisposableBag {
  private items: (() => void)[] = [];
  private disposed = false;

  add(fn: () => void): () => void {
    if (this.disposed) {
      fn();
      return fn;
    }
    this.items.push(fn);
    return fn;
  }

  listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (e: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  listen(target: EventTarget, type: string, handler: (e: Event) => void, options?: AddEventListenerOptions): void;
  listen(target: EventTarget, type: string, handler: (e: never) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, handler as EventListener, options);
    this.add(() => target.removeEventListener(type, handler as EventListener, options));
  }

  get size(): number {
    return this.items.length;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const items = this.items.reverse();
    this.items = [];
    for (const fn of items) {
      try {
        fn();
      } catch (e) {
        console.warn('[dispose] cleanup failed', e);
      }
    }
  }
}

/** Fetch with byte progress and abort support. Returns the full body as an ArrayBuffer. */
export async function fetchWithProgress(
  url: string,
  signal: AbortSignal,
  onProgress?: (loaded: number, total: number | null) => void,
): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
  const total = Number(res.headers.get('content-length')) || null;
  if (!res.body || !onProgress) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out.buffer;
}

/** Throttle progress events so the shell is not re-rendered per network chunk. */
export function throttleProgress(emit: (p: number) => void, minDelta = 0.02): (p: number) => void {
  let last = -1;
  return (p) => {
    if (p >= 1 || p - last >= minDelta) {
      last = p;
      emit(Math.max(0, Math.min(1, p)));
    }
  };
}
