"use client";

import { useEffect, useRef, useState } from "react";
import type { BufferGeometry, Material } from "three";
import { lossAt, traceDescent } from "../lib/gradient-descent";

export default function ResearchScene({ paused }: { paused: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(paused);
  const reconcileRef = useRef<(() => void) | null>(null);
  const [status, setStatus] = useState("loading");

  useEffect(() => {
    pausedRef.current = paused;
    reconcileRef.current?.();
  }, [paused]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let disposed = false;
    let release: (() => void) | undefined;

    async function initialize() {
      const THREE = await import("three");
      if (disposed || !element) return;
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setClearColor(0x080808, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      element.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x080808, 18, 35);
      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
      const landscape = new THREE.Group();
      scene.add(landscape);
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      let frame = 0;
      let elapsed = 0;
      let lastTime = 0;
      let visible = false;
      let contextLost = false;
      let distance = 19;
      const pointer = new THREE.Vector2();

      const resizeObserver = new ResizeObserver(resize);
      const visibilityObserver = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        reconcile();
      });
      const hero = element.closest<HTMLElement>(".hero");
      const onPointerMove = (event: PointerEvent) => {
        if (event.pointerType !== "mouse" || !hero) return;
        const bounds = hero.getBoundingClientRect();
        pointer.set((event.clientX - bounds.left) / bounds.width - 0.5, (event.clientY - bounds.top) / bounds.height - 0.5);
      };
      const onPointerLeave = () => pointer.set(0, 0);
      const onContextLost = () => { contextLost = true; reconcile(); };
      const onContextRestored = () => { contextLost = false; resize(); reconcile(); };
      release = () => {
        cancelAnimationFrame(frame);
        resizeObserver.disconnect();
        visibilityObserver.disconnect();
        document.removeEventListener("visibilitychange", reconcile);
        hero?.removeEventListener("pointermove", onPointerMove);
        hero?.removeEventListener("pointerleave", onPointerLeave);
        renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
        renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
        geometries.forEach((geometry) => geometry.dispose());
        materials.forEach((material) => material.dispose());
        renderer.dispose();
        renderer.domElement.remove();
        reconcileRef.current = null;
      };

      function surfacePoint(x: number, z: number, lift = 0) {
        return new THREE.Vector3(x, lossAt({ x, z }) - 0.9 + lift, z);
      }
      function line(points: InstanceType<typeof THREE.Vector3>[], color: number, opacity: number) {
        const geometry = new THREE.BufferGeometry().setFromPoints(points);
        const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
        geometries.add(geometry);
        materials.add(material);
        const result = new THREE.Line(geometry, material);
        landscape.add(result);
        return result;
      }

      const surfaceGeometry = new THREE.PlaneGeometry(11.6, 8.4, 92, 68);
      surfaceGeometry.rotateX(-Math.PI / 2);
      const positions = surfaceGeometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        positions.setY(i, lossAt({ x: positions.getX(i), z: positions.getZ(i) }) - 0.9);
      }
      surfaceGeometry.computeVertexNormals();
      const surfaceMaterial = new THREE.MeshStandardMaterial({
        color: 0x151515, metalness: 0.45, roughness: 0.62, side: THREE.DoubleSide,
      });
      geometries.add(surfaceGeometry);
      materials.add(surfaceMaterial);
      landscape.add(new THREE.Mesh(surfaceGeometry, surfaceMaterial));

      // Quadrilateral grid lines follow the exact same loss as the descent paths.
      for (let row = 0; row <= 28; row++) {
        const z = -4.2 + row * 0.3;
        line(Array.from({ length: 93 }, (_, i) => surfacePoint(-5.8 + i * 11.6 / 92, z, 0.008)), 0xaaaaaa, 0.23);
      }
      for (let column = 0; column <= 38; column++) {
        const x = -5.7 + column * 0.3;
        line(Array.from({ length: 69 }, (_, i) => surfacePoint(x, -4.2 + i * 8.4 / 68, 0.008)), 0xaaaaaa, 0.23);
      }

      // Solve level sets numerically, then project them onto the bowl.
      for (const level of [0.12, 0.35, 0.7, 1.15, 1.7]) {
        const contour = Array.from({ length: 161 }, (_, i) => {
          const angle = i / 160 * Math.PI * 2;
          let low = 0;
          let high = 6;
          for (let iteration = 0; iteration < 18; iteration++) {
            const radius = (low + high) / 2;
            if (lossAt({ x: Math.cos(angle) * radius, z: Math.sin(angle) * radius }) < level) low = radius;
            else high = radius;
          }
          return surfacePoint(Math.cos(angle) * high, Math.sin(angle) * high, 0.02);
        });
        line(contour, 0xdddddd, 0.4);
      }

      const markerGeometry = new THREE.SphereGeometry(0.085, 20, 12);
      const markerMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.8, roughness: 0.18, metalness: 0.4,
      });
      geometries.add(markerGeometry);
      materials.add(markerMaterial);
      const starts = [{ x: 4.8, z: 2.9 }, { x: -4.6, z: 2.4 }, { x: 1.8, z: -3.4 }];
      const trajectories = starts.map((start, index) => {
        const steps = traceDescent(start).map(({ x, z }) => surfacePoint(x, z, 0.06));
        // Resample the computed steps by distance so the downhill motion remains visible.
        const distances = [0];
        for (let i = 1; i < steps.length; i++) distances.push(distances[i - 1] + steps[i].distanceTo(steps[i - 1]));
        const total = distances[distances.length - 1];
        const path = Array.from({ length: 181 }, (_, i) => {
          const target = i / 180 * total;
          let step = 1;
          while (step < distances.length - 1 && distances[step] < target) step++;
          const fraction = (target - distances[step - 1]) / (distances[step] - distances[step - 1]);
          return steps[step - 1].clone().lerp(steps[step], fraction);
        });
        line(path, 0xffffff, 0.13);
        const trail = line(path, 0xffffff, 0.9);
        const marker = new THREE.Mesh(markerGeometry, markerMaterial);
        landscape.add(marker);
        return { path, trail, marker, phase: index * 6 + 2 };
      });

      const minimumGeometry = new THREE.RingGeometry(0.15, 0.19, 48);
      const minimumMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.8 });
      geometries.add(minimumGeometry);
      materials.add(minimumMaterial);
      const minimum = new THREE.Mesh(minimumGeometry, minimumMaterial);
      minimum.rotation.x = -Math.PI / 2;
      minimum.position.set(0, -0.86, 0);
      landscape.add(minimum);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x111111, 2));
      const key = new THREE.DirectionalLight(0xffffff, 3);
      key.position.set(-3, 8, 4);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xffffff, 2);
      rim.position.set(5, 1, -4);
      scene.add(rim);

      function updateSimulation() {
        trajectories.forEach(({ path, trail, marker, phase }) => {
          const cycle = (elapsed + phase) % 24;
          const progress = Math.min(cycle / 20, 1) * (path.length - 1);
          const index = Math.floor(progress);
          marker.position.copy(path[index]).lerp(path[Math.min(index + 1, path.length - 1)], progress - index);
          trail.geometry.setDrawRange(Math.max(0, index - 24), Math.min(index + 1, 25));
        });
        landscape.rotation.y = Math.sin(elapsed * 0.07) * 0.065;
        camera.position.set(distance * 0.4 + pointer.x * 0.25, distance * 0.8 + pointer.y * 0.16, distance * 0.6);
        camera.lookAt(0, 0, 0);
      }

      function render(time: number) {
        frame = 0;
        if (disposed || pausedRef.current || !visible || document.hidden || contextLost) return;
        elapsed += lastTime ? Math.min((time - lastTime) / 1000, 0.04) : 0;
        lastTime = time;
        updateSimulation();
        renderer.render(scene, camera);
        frame = requestAnimationFrame(render);
      }
      function reconcile() {
        cancelAnimationFrame(frame);
        frame = 0;
        lastTime = 0;
        if (!disposed && !contextLost && visible && !document.hidden && !pausedRef.current) frame = requestAnimationFrame(render);
        element?.setAttribute("data-animating", frame ? "true" : "false");
      }
      function resize() {
        if (!element || contextLost) return;
        const { width, height } = element.getBoundingClientRect();
        if (!width || !height) return;
        renderer.setSize(width, height);
        camera.aspect = width / height;
        distance = Math.max(16, 12 / camera.aspect);
        camera.updateProjectionMatrix();
        updateSimulation();
        renderer.render(scene, camera);
      }

      reconcileRef.current = reconcile;
      resizeObserver.observe(element);
      visibilityObserver.observe(element);
      document.addEventListener("visibilitychange", reconcile);
      hero?.addEventListener("pointermove", onPointerMove);
      hero?.addEventListener("pointerleave", onPointerLeave);
      renderer.domElement.addEventListener("webglcontextlost", onContextLost);
      renderer.domElement.addEventListener("webglcontextrestored", onContextRestored);
      resize();
      setStatus("ready");
    }

    initialize().catch(() => {
      release?.();
      if (!disposed) setStatus("unavailable");
    });
    return () => { disposed = true; release?.(); };
  }, []);

  return <div ref={host} className="research-scene" data-scene={status} aria-hidden="true" />;
}
