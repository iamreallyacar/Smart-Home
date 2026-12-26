import * as THREE from 'three';
import {
  buildBedroomDiorama,
  type BedroomDiorama,
  type BedroomSceneState,
  type BedroomVisualReadout,
  type InteractiveDevice,
} from './bedroomScene';

export interface BedroomViewportOptions {
  onDeviceClick?: (device: InteractiveDevice) => void;
}

export interface BedroomViewport {
  applyState(state: BedroomSceneState): void;
  setTargetState(state: BedroomSceneState): void;
  setActiveRoom(roomId: string, options?: { immediate?: boolean }): void;
  readVisuals(): BedroomVisualReadout;
  dispose(): void;
}

export function mountBedroomViewport(
  container: HTMLElement,
  options: BedroomViewportOptions = {},
): BedroomViewport {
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

  let rafId: number | null = null;
  let lastFrameTime = 0;

  const renderFrame = () => {
    renderer.render(diorama.scene, diorama.camera);
  };

  const stopAnimation = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const startAnimation = () => {
    if (rafId !== null) return;
    lastFrameTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;
      const keepGoing = diorama.stepAnimation(dt);
      renderFrame();
      if (keepGoing) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };
    rafId = requestAnimationFrame(tick);
  };

  const getPointerNdc = (event: PointerEvent | MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    return { ndcX, ndcY };
  };

  const handlePointerMove = (event: PointerEvent) => {
    const coords = getPointerNdc(event);
    const device = coords ? diorama.pickDevice(coords.ndcX, coords.ndcY) : null;
    if (device !== diorama.getHoveredDevice()) {
      diorama.setHoveredDevice(device);
      canvas.style.cursor = device ? 'pointer' : 'default';
      renderFrame();
    }
  };

  const handlePointerLeave = () => {
    if (diorama.getHoveredDevice() !== null) {
      diorama.setHoveredDevice(null);
      canvas.style.cursor = 'default';
      renderFrame();
    }
  };

  const handleClick = (event: MouseEvent) => {
    if (!options.onDeviceClick) return;
    const coords = getPointerNdc(event);
    if (!coords) return;
    const device = diorama.pickDevice(coords.ndcX, coords.ndcY);
    if (device) {
      options.onDeviceClick(device);
    }
  };

  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('click', handleClick);

  let lastWidth = 0;
  let lastHeight = 0;

  const resize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    if (width === lastWidth && height === lastHeight) return;
    lastWidth = width;
    lastHeight = height;
    renderer.setSize(width, height, false);
    diorama.setViewportSize(width, height);
    renderFrame();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  return {
    applyState(state) {
      stopAnimation();
      diorama.applyState(state);
      renderFrame();
    },
    setTargetState(state) {
      diorama.setTargetState(state);
      startAnimation();
    },
    setActiveRoom(roomId, opts) {
      diorama.setActiveRoom(roomId, opts);
      if (opts?.immediate) {
        renderFrame();
      } else {
        startAnimation();
      }
    },
    readVisuals: () => diorama.readVisuals(),
    dispose() {
      stopAnimation();
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerleave', handlePointerLeave);
      canvas.removeEventListener('click', handleClick);
      resizeObserver.disconnect();
      diorama.dispose();
      renderer.forceContextLoss();
      renderer.dispose();
      canvas.remove();
    },
  };
}
