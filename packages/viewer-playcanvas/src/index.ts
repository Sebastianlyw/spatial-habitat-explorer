import type { ViewerAdapterOptions } from '@she/shared-types';
import { SplatViewer } from './splat-viewer';

export { SplatViewer };
export const createSplatViewer = async (options: ViewerAdapterOptions) => new SplatViewer(options);
