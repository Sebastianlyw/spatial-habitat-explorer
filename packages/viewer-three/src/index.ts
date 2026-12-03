import type { ViewerAdapterOptions } from '@she/shared-types';
import { MeshViewer, type MeshViewerConfig } from './mesh-viewer';
import { PanoramaViewer } from './panorama-viewer';
import { VideoViewer } from './video-viewer';

export { MeshViewer, PanoramaViewer, VideoViewer };
export { liveRendererCount } from './three-base';
export { TextureCache } from './panorama-viewer';

export const createMeshViewer = async (options: ViewerAdapterOptions, config?: MeshViewerConfig) => new MeshViewer(options, config);
export const createPanoramaViewer = async (options: ViewerAdapterOptions) => new PanoramaViewer(options);
export const createVideoViewer = async (options: ViewerAdapterOptions) => new VideoViewer(options);
