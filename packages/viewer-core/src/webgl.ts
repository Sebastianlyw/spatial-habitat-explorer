/** Feature detection for WebGL2 (all three engines require it in this project). */
export function detectWebGL2(doc: Document = document): { supported: boolean; reason?: string } {
  try {
    const canvas = doc.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return { supported: false, reason: 'WebGL 2 is not available in this browser or is disabled.' };
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { supported: true };
  } catch (e) {
    return { supported: false, reason: e instanceof Error ? e.message : 'WebGL check failed' };
  }
}

/** Attach context loss handlers to a canvas. Returns a cleanup function. */
export function watchContextLoss(canvas: HTMLCanvasElement, onLost: () => void, onRestored: () => void): () => void {
  const lost = (e: Event) => {
    e.preventDefault(); // allow restoration
    onLost();
  };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  return () => {
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
  };
}
