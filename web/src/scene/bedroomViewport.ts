import * as THREE from 'three';
import {
  buildBedroomDiorama,
  frameBedroomCamera,
  type BedroomDiorama,
  type BedroomSceneState,
  type BedroomVisualReadout,
} from './bedroomScene';

export interface BedroomViewport {
  applyState(state: BedroomSceneState): void;
  readVisuals(): BedroomVisualReadout;
  dispose(): void;
}

export function mountBedroomViewport(container: HTMLElement): BedroomViewport {
  const diorama: BedroomDiorama = buildBedroomDiorama();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.appendChild(canvas);

  const renderFrame = () => {
    renderer.render(diorama.scene, diorama.camera);
  };

  const resize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);
    frameBedroomCamera(diorama.camera, width, height);
    renderFrame();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  window.addEventListener('resize', resize);
  resize();

  return {
    applyState(state) {
      diorama.applyState(state);
      renderFrame();
    },
    readVisuals: () => diorama.readVisuals(),
    dispose() {
      resizeObserver.disconnect();
      window.removeEventListener('resize', resize);
      diorama.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
