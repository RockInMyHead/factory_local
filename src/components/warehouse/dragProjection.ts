import { Camera, Plane, Raycaster, Vector2, Vector3 } from 'three';

/** Keep the grabbed point under the pointer using the camera and height at pointer-down. */
export function createDragProjection(camera: Camera, canvas: HTMLElement, height: number) {
  camera.updateMatrixWorld();
  const view = camera.clone();
  view.updateMatrixWorld();
  const rect = canvas.getBoundingClientRect();
  const ray = new Raycaster();
  const plane = new Plane(new Vector3(0, 1, 0), -height);
  const pointer = new Vector2();
  const point = new Vector3();
  return (clientX: number, clientY: number): Vector3 | null => {
    if (!rect.width || !rect.height) return null;
    pointer.set((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    ray.setFromCamera(pointer, view);
    if (Math.abs(ray.ray.direction.y) < 0.01) return null;
    return ray.ray.intersectPlane(plane, point);
  };
}
