import { useFrame, useThree } from '@react-three/fiber';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls as OrbitControlsClass } from 'three-stdlib';
import { useWarehouseStore } from '@/store/warehouseStore';
import { getFloorOverview } from './cameraOverview';
import { constrainCameraToFloor } from './cameraFloorGuard';
import { applyCameraZoom } from './cameraZoom';
import { cameraResponse, cameraFlightEase, wheelZoomImpulse } from './cameraMotion';

/** Фиксированный изометрический обзор пола 40×40 м (ближе, чем раньше, чтобы пол заполнял кадр) */
const OVERVIEW_POSITION = new THREE.Vector3(0, 22, 19);
const OVERVIEW_TARGET = new THREE.Vector3(0, 0, 0);

const lastOverview = {
  position: OVERVIEW_POSITION.clone(),
  target: OVERVIEW_TARGET.clone(),
};

/** Единое управление камерой: ЛКМ/1 палец — панорама, ПКМ/2 пальца — вращение, колесо/щипок — масштаб. */
export function WarehouseCameraRig() {
  const objectRotationDragging = useWarehouseStore((s) => s.objectRotationDragging);
  const selectedTool = useWarehouseStore((s) => s.selectedTool);
  const floorPlan = useWarehouseStore((s) => s.floorPlan);
  const activeRoomId = useWarehouseStore((s) => s.activeRoomId);
  const { camera, gl, size } = useThree();
  const getOverviewForFloor = useCallback((floor: typeof floorPlan) => getFloorOverview(
    floor,
    camera instanceof THREE.PerspectiveCamera ? camera.fov : 50,
    size.width / Math.max(1, size.height),
  ), [camera, size.width, size.height]);
  const controls = useMemo(() => new OrbitControlsClass(camera, gl.domElement), [camera, gl.domElement]);
  const shelfDragCameraRef = useRef<{ position: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const flyRef = useRef<{
    fromPosition: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toPosition: THREE.Vector3;
    toTarget: THREE.Vector3;
    startedAt: number;
    durationMs: number;
    prepared?: boolean;
  } | null>(null);
  const lastRoomRef = useRef(activeRoomId);
  const zoomImpulseRef = useRef(0);
  const zoomCursorRef = useRef<THREE.Vector2 | null>(null);
  const zoomRay = useMemo(() => new THREE.Raycaster(), []);
  const groundPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), []);
  const cancelFlight = useCallback(() => {
    flyRef.current = null;
    if (!useWarehouseStore.getState().objectRotationDragging) controls.enabled = useWarehouseStore.getState().selectedTool !== 'rotate';
  }, [controls]);
  const initializedRoomRef = useRef<string | null>(null);
  const cameraControlsAllowed = selectedTool !== 'rotate';
  const zoneDrawingMode = selectedTool === 'zone';

  useEffect(() => {
    controls.enableDamping = true;
    // Во время захвата объекта управление камерой отключено, но после него
    // колесо мыши и жест масштабирования должны работать и в режиме перемещения.
    controls.enabled = cameraControlsAllowed && !objectRotationDragging;
    controls.dampingFactor = 0.15;
    controls.screenSpacePanning = false;
    controls.enablePan = true;
    controls.enableZoom = true;
    controls.zoomToCursor = true;
    controls.enableRotate = true;
    controls.minDistance = 0.6;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.rotateSpeed = 0.65;
    controls.panSpeed = 0.7;
    controls.zoomSpeed = 0.85;
    // Reserve left drag for drawing; keep navigation available in zone mode.
    controls.mouseButtons = zoneDrawingMode
      ? { MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }
      : { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    controls.touches = {
      ONE: THREE.TOUCH.PAN,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };
  }, [cameraControlsAllowed, controls, objectRotationDragging, zoneDrawingMode]);

  useEffect(() => {
    const interrupt = () => {
      cancelFlight();
      zoomImpulseRef.current = 0;
    };
    const wheel = (event: WheelEvent) => {
      if (useWarehouseStore.getState().objectRotationDragging) return;
      cancelFlight();
      if (!controls.enabled || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) * 1.25) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const rect = gl.domElement.getBoundingClientRect();
      zoomCursorRef.current = new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
      zoomImpulseRef.current = THREE.MathUtils.clamp(zoomImpulseRef.current + wheelZoomImpulse(event.deltaY, event.deltaMode, rect.height), -0.6, 0.6);
    };
    gl.domElement.addEventListener('pointerdown', interrupt, true);
    gl.domElement.addEventListener('wheel', wheel, { capture: true, passive: false });
    window.addEventListener('blur', interrupt);
    return () => {
      gl.domElement.removeEventListener('pointerdown', interrupt, true);
      gl.domElement.removeEventListener('wheel', wheel, true);
      window.removeEventListener('blur', interrupt);
    };
  }, [cancelFlight, controls, gl.domElement]);

  useEffect(() => {
    const guard = () => {
      // zoomToCursor and vertical pan can shift the orbit anchor below the
      // floor even when minDistance is respected. Correct synchronously.
      constrainCameraToFloor(camera.position, controls.target, Math.max(0.3, camera.near * 2));
    };
    controls.addEventListener('change', guard);
    guard();
    return () => controls.removeEventListener('change', guard);
  }, [camera, controls]);

  useLayoutEffect(() => {
    const overview = getOverviewForFloor(floorPlan);
    controls.maxDistance = overview.maxDistance;
    camera.far = overview.far;
    camera.updateProjectionMatrix();
  }, [camera, controls, floorPlan, getOverviewForFloor]);

  useEffect(() => {
    const panHorizontalGesture = (event: WheelEvent) => {
      if (!controls.enabled || !controls.enablePan || (!event.shiftKey && Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.25)) return;
      // OrbitControls only reads deltaY from wheel events. A two-finger
      // horizontal trackpad gesture needs its own camera pan.
      event.preventDefault();
      event.stopImmediatePropagation();
      const pixelDelta = (event.shiftKey ? event.deltaY || event.deltaX : event.deltaX) * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? gl.domElement.clientHeight : 1);
      const viewHeight = Math.max(1, gl.domElement.clientHeight);
      const distance = camera.position.distanceTo(controls.target);
      const worldPerPixel = camera instanceof THREE.PerspectiveCamera
        ? 2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / viewHeight
        : camera instanceof THREE.OrthographicCamera
          ? (camera.top - camera.bottom) / camera.zoom / viewHeight
          : 0;
      const shift = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(-pixelDelta * worldPerPixel);
      camera.position.add(shift);
      controls.target.add(shift);
      controls.update();
    };
    gl.domElement.addEventListener('wheel', panHorizontalGesture, { capture: true, passive: false });
    return () => gl.domElement.removeEventListener('wheel', panHorizontalGesture, true);
  }, [camera, controls, gl.domElement]);

  useEffect(() => {
    if (objectRotationDragging) {
      zoomImpulseRef.current = 0;
      flyRef.current = null;
      if (!shelfDragCameraRef.current) {
        shelfDragCameraRef.current = {
          position: camera.position.clone(),
          target: controls.target.clone(),
        };
      }
      controls.enabled = false;
      // Clear any pending camera inertia before restoring the captured view.
      // Otherwise it resumes after the shelf is released and looks like a jump.
      controls.enableDamping = false;
      controls.update();
      camera.position.copy(shelfDragCameraRef.current.position);
      controls.target.copy(shelfDragCameraRef.current.target);
      controls.update();
      controls.enableDamping = true;
      return;
    }

    const snapshot = shelfDragCameraRef.current;
    if (!snapshot) return;

    // OrbitControls успевает увидеть начальный pointerdown на canvas раньше,
    // чем R3F определит захват стеллажа. После pointerup возвращаем камеру и
    // target к снимку и включаем controls лишь на следующем кадре: так остаток
    // жеста не превращается в панорамирование вокруг новой точки.
    controls.enabled = false;
    const frame = window.requestAnimationFrame(() => {
      camera.position.copy(snapshot.position);
      controls.target.copy(snapshot.target);
      controls.update();
      camera.updateProjectionMatrix();
      lastOverview.position.copy(snapshot.position);
      lastOverview.target.copy(snapshot.target);
      shelfDragCameraRef.current = null;
      controls.enabled = cameraControlsAllowed;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [camera, cameraControlsAllowed, controls, objectRotationDragging]);

  useEffect(() => {
    const preventContextMenu = (event: MouseEvent) => event.preventDefault();
    gl.domElement.addEventListener('contextmenu', preventContextMenu);
    return () => gl.domElement.removeEventListener('contextmenu', preventContextMenu);
  }, [gl.domElement]);

  useEffect(() => {
    const zoom = (event: Event) => {
      const factor = Number((event as CustomEvent<{ factor?: number }>).detail?.factor);
      if (!Number.isFinite(factor) || factor <= 0 || useWarehouseStore.getState().objectRotationDragging) return;
      cancelFlight();
      zoomCursorRef.current = null;
      zoomImpulseRef.current = THREE.MathUtils.clamp(zoomImpulseRef.current + Math.log(factor), -0.6, 0.6);
    };
    const fit = () => {
      if (useWarehouseStore.getState().objectRotationDragging) return;
      const overview = getOverviewForFloor(floorPlan);
      zoomImpulseRef.current = 0;
      flyRef.current = { fromPosition: camera.position.clone(), fromTarget: controls.target.clone(), toPosition: overview.position, toTarget: overview.target, startedAt: performance.now(), durationMs: 620 };
      controls.enabled = false;
    };
    const focus = (event: Event) => {
      if (useWarehouseStore.getState().objectRotationDragging) return;
      zoomImpulseRef.current = 0;
      const detail = (event as CustomEvent<{ target?: [number, number, number]; distance?: number }>).detail;
      if (!Array.isArray(detail?.target) || detail.target.length !== 3 || detail.target.some((value) => !Number.isFinite(value))) return;
      const target = new THREE.Vector3(detail.target[0], detail.target[1], detail.target[2]);
      const distance = THREE.MathUtils.clamp(Number(detail.distance) || 8, 5, 24);
      const currentDirection = camera.position.clone().sub(controls.target).normalize();
      if (currentDirection.lengthSq() < 0.001) currentDirection.set(0.65, 0.75, 0.65).normalize();
      const position = target.clone().add(currentDirection.multiplyScalar(distance));
      flyRef.current = {
        fromPosition: camera.position.clone(),
        fromTarget: controls.target.clone(),
        toPosition: position,
        toTarget: target,
        startedAt: performance.now(),
        durationMs: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 850,
      };
      controls.enabled = false;
    };
    window.addEventListener('warehouse-camera-zoom', zoom);
    window.addEventListener('warehouse-camera-fit', fit);
    window.addEventListener('warehouse-camera-focus', focus);
    return () => {
      window.removeEventListener('warehouse-camera-zoom', zoom);
      window.removeEventListener('warehouse-camera-fit', fit);
      window.removeEventListener('warehouse-camera-focus', focus);
    };
  }, [camera, controls, floorPlan, getOverviewForFloor, cancelFlight]);

  useEffect(() => {
    return () => {
      controls.dispose();
    };
  }, [controls]);

  useLayoutEffect(() => {
    const overview = getOverviewForFloor(floorPlan);
    camera.position.copy(overview.position);
    camera.up.set(0, 1, 0);
    controls.target.copy(overview.target);
    controls.update();
    camera.updateProjectionMatrix();
    lastOverview.position.copy(overview.position);
    lastOverview.target.copy(overview.target);
    initializedRoomRef.current = activeRoomId;
    lastRoomRef.current = activeRoomId;
  }, [camera, controls]);

  useEffect(() => {
    if (lastRoomRef.current === activeRoomId) return;
    lastRoomRef.current = activeRoomId;
    initializedRoomRef.current = activeRoomId;
    const { position, target } = getOverviewForFloor(floorPlan);
    flyRef.current = {
      fromPosition: camera.position.clone(),
      fromTarget: controls.target.clone(),
      toPosition: position,
      toTarget: target,
      startedAt: performance.now(),
      durationMs: 760,
    };
    controls.enabled = false;
  }, [activeRoomId, camera, controls, floorPlan.centerX, floorPlan.centerZ, floorPlan.depth, floorPlan.width, getOverviewForFloor]);

  const persistCamera = useCallback(() => {
    if (!cameraControlsAllowed || objectRotationDragging) return;
    lastOverview.position.copy(camera.position);
    lastOverview.target.copy(controls.target);
  }, [camera, cameraControlsAllowed, controls, objectRotationDragging]);

  useFrame((_, delta) => {
    if (useWarehouseStore.getState().objectRotationDragging) {
      controls.enabled = false;
      zoomImpulseRef.current = 0;
      flyRef.current = null;
      return;
    }
    controls.dampingFactor = cameraResponse(delta);
    const fly = flyRef.current;
    if (fly) {
      if (!fly.prepared) {
        // Flush leftover orbit inertia without allowing it to alter the
        // scripted flight's starting frame.
        controls.enableDamping = false;
        controls.update();
        camera.position.copy(fly.fromPosition);
        controls.target.copy(fly.fromTarget);
        controls.update();
        controls.enableDamping = true;
        fly.prepared = true;
      }
      const t = fly.durationMs === 0 ? 1 : Math.min(1, (performance.now() - fly.startedAt) / fly.durationMs);
      const eased = cameraFlightEase(t);
      camera.position.lerpVectors(fly.fromPosition, fly.toPosition, eased);
      controls.target.lerpVectors(fly.fromTarget, fly.toTarget, eased);
      controls.update();
      camera.updateProjectionMatrix();
      if (t >= 1) {
        flyRef.current = null;
        lastOverview.position.copy(fly.toPosition);
        lastOverview.target.copy(fly.toTarget);
        controls.enabled = cameraControlsAllowed && !objectRotationDragging;
      }
      return;
    }
    // Даже update() с выключенным вводом продолжает damping.
    if (controls.enabled) controls.update();
    if (controls.enabled && Math.abs(zoomImpulseRef.current) > 0.0001) {
      const cursor = zoomCursorRef.current;
      let anchor: THREE.Vector3 | null = null;
      camera.updateMatrixWorld();
      if (cursor) {
        zoomRay.setFromCamera(cursor, camera);
        anchor = zoomRay.ray.intersectPlane(groundPlane, new THREE.Vector3());
      }
      const impulse = zoomImpulseRef.current * cameraResponse(delta, 0.075);
      zoomImpulseRef.current -= impulse;
      applyCameraZoom(controls, Math.exp(impulse));
      camera.updateMatrixWorld();
      if (anchor && cursor) {
        zoomRay.setFromCamera(cursor, camera);
        const after = zoomRay.ray.intersectPlane(groundPlane, new THREE.Vector3());
        if (after) {
          const shift = anchor.sub(after);
          camera.position.add(shift);
          controls.target.add(shift);
          controls.update();
        }
      }
    }
    constrainCameraToFloor(camera.position, controls.target, Math.max(0.3, camera.near * 2));
  });

  useEffect(() => {
    controls.addEventListener('change', persistCamera);
    controls.addEventListener('end', persistCamera);
    return () => {
      controls.removeEventListener('change', persistCamera);
      controls.removeEventListener('end', persistCamera);
    };
  }, [controls, persistCamera]);

  return null;
}
