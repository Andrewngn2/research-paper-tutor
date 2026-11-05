"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { Material, BufferGeometry, Texture } from "three";
import { PAPER_HELIX_IMAGES } from "../lib/paper-helix-images";

type Props = {
  /** The tall scroll section; its scroll progress (0 → 1) drives the helix. */
  track: RefObject<HTMLElement | null>;
  paused: boolean;
};

const RADIUS = 2.7;
const TURN = (Math.PI * 2) / 6.5;
const RISE = 0.62;
/** Each image appears twice so the column stays dense through the whole scroll. */
const PANELS = [...PAPER_HELIX_IMAGES, ...PAPER_HELIX_IMAGES];
/** With motion off, the helix holds one composed pose instead of following the scroll. */
const STILL_PROGRESS = 0.34;

/**
 * A helix of curved panels textured with figures and pages from a CC BY research paper. Scrolling the track
 * raises and turns the helix through the frame; the pointer tilts it slightly. Writes --helix-progress on the
 * track so CSS can fade the hero copy as panels pass over it.
 */
export default function PaperHelixScene({ track, paused }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(paused);
  const wakeRef = useRef<(() => void) | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    pausedRef.current = paused;
    wakeRef.current?.();
  }, [paused]);

  useEffect(() => {
    const element = host.current;
    const section = track.current;
    if (!element || !section) return;
    let disposed = false;
    let release: (() => void) | undefined;

    async function initialize() {
      const THREE = await import("three");
      if (disposed || !element || !section) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "high-performance" });
      } catch {
        setFailed(true);
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      element.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x0f0f0f, 11, 19);
      const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 50);
      camera.position.set(0, 0, 11.5);
      const helix = new THREE.Group();
      scene.add(helix);

      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      const textures = new Set<Texture>();
      const loader = new THREE.TextureLoader();
      const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
      const waiting = new Map<string, InstanceType<typeof THREE.MeshBasicMaterial>[]>();

      PANELS.forEach((image, index) => {
        const height = image.height * 0.82;
        const width = height * image.aspect;
        const theta = width / RADIUS;
        const geometry = new THREE.CylinderGeometry(RADIUS, RADIUS, height, 28, 1, true, -theta / 2, theta);
        // Default cylinder UVs read left-to-right from outside; panels on the far side show their mirrored back.
        const material = new THREE.MeshBasicMaterial({ color: 0x222222, side: THREE.DoubleSide, transparent: true, opacity: 0, fog: true });
        waiting.set(image.src, [...(waiting.get(image.src) ?? []), material]);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.rotation.y = index * TURN;
        mesh.position.y = -index * RISE;
        mesh.userData.reveal = 0;
        helix.add(mesh);
        geometries.add(geometry);
        materials.add(material);
      });
      const span = (PANELS.length - 1) * RISE;
      // Load each image once and share the texture between its repeated panels.
      for (const [src, waitingMaterials] of waiting) {
        loader.load(src, (texture) => {
          if (disposed) { texture.dispose(); return; }
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = maxAnisotropy;
          textures.add(texture);
          for (const material of waitingMaterials) {
            material.map = texture;
            material.color.set(0xffffff);
            material.needsUpdate = true;
          }
          wake();
        });
      }

      let frame = 0;
      let visible = true;
      let last = performance.now();
      let spin = 0;
      const pointer = { x: 0, y: 0, tx: 0, ty: 0, inside: false, ndc: new THREE.Vector2(9, 9) };
      const raycaster = new THREE.Raycaster();
      // Panel brightness: the hovered panel lights up, the rest dim; with nothing hovered all sit at a calm level.
      const RESTING = 0.86;
      const DIMMED = 0.38;
      let progress = 0;
      let smoothProgress = 0;

      function resize() {
        const width = element!.clientWidth || window.innerWidth;
        const height = element!.clientHeight || window.innerHeight;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        // Keep the helix comfortably inside narrow screens.
        camera.position.z = width < 700 ? 15 : 11.5;
        camera.updateProjectionMatrix();
      }

      function readProgress() {
        const rect = section!.getBoundingClientRect();
        const travel = Math.max(1, rect.height - window.innerHeight);
        progress = Math.min(1, Math.max(0, -rect.top / travel));
      }

      function render(now: number) {
        frame = 0;
        const delta = Math.min(0.05, (now - last) / 1000);
        last = now;
        const still = pausedRef.current;
        readProgress();
        smoothProgress = still ? STILL_PROGRESS : smoothProgress + (progress - smoothProgress) * Math.min(1, delta * 6);
        section!.style.setProperty("--helix-progress", smoothProgress.toFixed(4));
        if (!still) spin += delta * 0.06;
        pointer.x += (pointer.tx - pointer.x) * Math.min(1, delta * 3);
        pointer.y += (pointer.ty - pointer.y) * Math.min(1, delta * 3);

        // Panels start below the fold, rise through the headline, and keep turning as the student scrolls.
        helix.position.y = -5.2 + smoothProgress * (span + 6.2);
        helix.rotation.y = smoothProgress * Math.PI * 2.1 + spin;
        helix.rotation.x = 0.1 + pointer.y * 0.06;
        helix.rotation.z = pointer.x * -0.05;
        helix.position.x = pointer.x * 0.25;

        helix.updateMatrixWorld();
        let hovered: unknown = null;
        if (pointer.inside) {
          raycaster.setFromCamera(pointer.ndc, camera);
          hovered = raycaster.intersectObjects(helix.children, false)[0]?.object ?? null;
        }
        let settling = false;
        for (const mesh of helix.children) {
          const material = (mesh as InstanceType<typeof THREE.Mesh>).material as InstanceType<typeof THREE.MeshBasicMaterial>;
          const target = material.map ? 1 : 0;
          const ease = still ? 1 : Math.min(1, delta * 6);
          const reveal = still ? target : mesh.userData.reveal + (target - mesh.userData.reveal) * Math.min(1, delta * 2.5);
          mesh.userData.reveal = reveal;
          material.opacity = reveal;
          const isHovered = mesh === hovered;
          const shade = hovered ? (isHovered ? 1 : DIMMED) : RESTING;
          const current = (mesh.userData.shade as number | undefined) ?? RESTING;
          const next = current + (shade - current) * ease;
          mesh.userData.shade = next;
          if (material.map) material.color.setScalar(next);
          const scale = mesh.scale.x + ((isHovered ? 1.07 : 1) - mesh.scale.x) * ease;
          mesh.scale.setScalar(scale);
          if (Math.abs(target - reveal) > 0.01 || Math.abs(shade - next) > 0.01) settling = true;
        }
        section!.dataset.paperHover = hovered ? "true" : "false";
        renderer.render(scene, camera);
        if (visible && !document.hidden && (!still || settling)) frame = requestAnimationFrame(render);
      }

      function wake() {
        if (!frame && visible && !document.hidden) {
          last = performance.now();
          frame = requestAnimationFrame(render);
        }
      }
      wakeRef.current = wake;

      function onPointer(event: PointerEvent) {
        pointer.tx = (event.clientX / window.innerWidth) * 2 - 1;
        pointer.ty = (event.clientY / window.innerHeight) * 2 - 1;
        const rect = element!.getBoundingClientRect();
        pointer.inside = event.pointerType !== "touch" && event.clientY >= rect.top && event.clientY <= rect.bottom;
        pointer.ndc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
        if (!pausedRef.current) wake();
      }
      function onScroll() { wake(); }
      function onLeave() { pointer.inside = false; wake(); }
      const observer = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible) wake();
      });
      observer.observe(section);
      const resizeObserver = new ResizeObserver(() => { resize(); wake(); });
      resizeObserver.observe(element);
      window.addEventListener("pointermove", onPointer, { passive: true });
      window.addEventListener("scroll", onScroll, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
      document.addEventListener("visibilitychange", wake);
      resize();
      wake();

      release = () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        resizeObserver.disconnect();
        window.removeEventListener("pointermove", onPointer);
        window.removeEventListener("scroll", onScroll);
        document.documentElement.removeEventListener("pointerleave", onLeave);
        document.removeEventListener("visibilitychange", wake);
        wakeRef.current = null;
        geometries.forEach((item) => item.dispose());
        materials.forEach((item) => item.dispose());
        textures.forEach((item) => item.dispose());
        renderer.dispose();
        renderer.domElement.remove();
      };
    }

    void initialize();
    return () => {
      disposed = true;
      release?.();
    };
  }, [track]);

  return <div ref={host} className="paper-helix" aria-hidden="true" data-failed={failed || undefined} />;
}
