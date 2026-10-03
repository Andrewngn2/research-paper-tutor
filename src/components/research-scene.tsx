"use client";

import { useEffect, useRef, useState } from "react";
import type { BufferGeometry, Material, Object3D, Texture, Vector3, Euler } from "three";

/** Printed ink is a texture; the sheets and equation glyphs are actual 3D geometry. */
function drawPaper(index: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Paper texture could not be created");
  ctx.fillStyle = index === 1 ? "#eae2d5" : "#fff9ec";
  ctx.fillRect(0, 0, 768, 1024);
  ctx.fillStyle = "#5c464b";
  ctx.font = "18px Georgia, serif";
  ctx.fillText("RESEARCH NOTES", 62, 65);
  ctx.fillStyle = "#302b32";
  ctx.font = "bold 38px Georgia, serif";
  ctx.fillText(["On the nature of ideas", "Patterns & possibilities", "A question of perspective"][index], 62, 132);
  ctx.font = "20px Georgia, serif";
  ctx.fillText("An exploration in mathematics and understanding", 62, 170);
  ctx.fillStyle = "#bfa99c";
  ctx.fillRect(62, 196, 644, 2);
  ctx.fillStyle = "#54454a";
  ctx.font = "bold 19px Georgia, serif";
  ctx.fillText("Abstract", 62, 239);
  for (let row = 0; row < 5; row++) {
    ctx.fillStyle = "#8d8180";
    ctx.fillRect(62, 260 + row * 15, 580 - ((row * 59 + index * 37) % 120), 3);
  }
  ctx.fillStyle = "#4b3947";
  ctx.font = "italic 38px Georgia, serif";
  ctx.textAlign = "center";
  ctx.fillText(["f(x) = ∫ p(x, y) dy", "E = mc²", "∑ aₙ xⁿ = f(x)"][index], 384, 399);
  ctx.textAlign = "left";
  for (let col = 0; col < 2; col++) {
    const x = 62 + col * 340;
    ctx.font = "bold 19px Georgia, serif";
    ctx.fillText(col === 0 ? "The underlying idea" : "A new perspective", x, 465);
    for (let row = 0; row < 25; row++) {
      ctx.fillStyle = row % 6 === 5 ? "#b4a7a0" : "#8d8180";
      const length = row % 6 === 5 ? 175 : 280 - ((row * 23 + col * 31 + index * 41) % 45);
      ctx.fillRect(x, 486 + row * 16, length, 3);
    }
  }
  ctx.fillStyle = "#eee3d8";
  ctx.fillRect(415, 659, 267, 166);
  ctx.strokeStyle = "#aa8476";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(439, 790);
  ctx.lineTo(439, 684);
  ctx.moveTo(439, 790);
  ctx.lineTo(658, 790);
  ctx.stroke();
  ctx.strokeStyle = "#674e66";
  ctx.beginPath();
  for (let x = 0; x <= 212; x++) {
    const y = 749 - Math.sin(x / 48 + index) * 31 - x * 0.12;
    if (!x) ctx.moveTo(444 + x, y);
    else ctx.lineTo(444 + x, y);
  }
  ctx.stroke();
  ctx.font = "16px Georgia, serif";
  ctx.fillStyle = "#857170";
  ctx.fillText("A thought, taking shape.", 62, 955);
  ctx.fillText(String(index + 1), 689, 955);
  return canvas;
}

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
    const abort = new AbortController();

    async function initialize() {
      const [THREE, { TextGeometry }, { FontLoader }, fontResponse] = await Promise.all([
        import("three"),
        import("three/addons/geometries/TextGeometry.js"),
        import("three/addons/loaders/FontLoader.js"),
        fetch("/fonts/helvetiker-regular.typeface.json", { signal: abort.signal }),
      ]);
      if (!fontResponse.ok) throw new Error("Equation font could not be loaded");
      const font = new FontLoader().parse(await fontResponse.json());
      if (disposed || !element) return;

      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.25;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      element.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 40);
      camera.position.set(0, 0, 13);
      const composition = new THREE.Group();
      scene.add(composition);

      // Register resources as they are made, including partial initialization failures.
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      const textures = new Set<Texture>();
      let frame = 0;
      let elapsed = 0;
      let lastTime = 0;
      let visible = false;
      let contextLost = false;
      const disposeShadows: (() => void)[] = [];
      const resizeObserver = new ResizeObserver(resize);
      const visibilityObserver = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; reconcile(); });
      const hero = element.closest<HTMLElement>(".hero");
      const pointer = new THREE.Vector2();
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
        resizeObserver?.disconnect();
        visibilityObserver?.disconnect();
        document.removeEventListener("visibilitychange", reconcile);
        hero?.removeEventListener("pointermove", onPointerMove);
        hero?.removeEventListener("pointerleave", onPointerLeave);
        renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
        renderer.domElement.removeEventListener("webglcontextrestored", onContextRestored);
        geometries.forEach((geometry) => geometry.dispose());
        materials.forEach((material) => material.dispose());
        textures.forEach((texture) => texture.dispose());
        disposeShadows.forEach((dispose) => dispose());
        renderer.dispose();
        renderer.domElement.remove();
        reconcileRef.current = null;
      };

      const paperEdge = new THREE.MeshStandardMaterial({ color: "#dccab4", roughness: 0.8 });
      const paperBack = new THREE.MeshStandardMaterial({ color: "#efe3d1", roughness: 0.75 });
      const gold = new THREE.MeshStandardMaterial({ color: "#e8b59a", metalness: 0.55, roughness: 0.28 });
      const lavender = new THREE.MeshStandardMaterial({ color: "#b7a8cb", metalness: 0.35, roughness: 0.3 });
      [paperEdge, paperBack, gold, lavender].forEach((material) => materials.add(material));
      const objects: { object: Object3D; position: Vector3; rotation: Euler; phase: number; turn: boolean }[] = [];

      function float(object: Object3D, position: [number, number, number], rotation: [number, number, number], turn = false) {
        object.position.set(...position);
        object.rotation.set(...rotation);
        composition.add(object);
        objects.push({ object, position: object.position.clone(), rotation: object.rotation.clone(), phase: objects.length * 1.3, turn });
      }

      function paper(index: number, width: number, height: number) {
        const texture = new THREE.CanvasTexture(drawPaper(index));
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        textures.add(texture);
        const ink = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.75 });
        materials.add(ink);
        const geometry = new THREE.BoxGeometry(width, height, 0.025, 28, 40, 1);
        geometries.add(geometry);
        const vertices = geometry.attributes.position;
        for (let i = 0; i < vertices.count; i++) {
          const x = vertices.getX(i) / width;
          const y = vertices.getY(i) / height;
          const bend = Math.pow(x + 0.1, 2) * 0.85 + Math.sin(y * Math.PI) * 0.16;
          vertices.setZ(i, vertices.getZ(i) + bend);
        }
        geometry.computeVertexNormals();
        const mesh = new THREE.Mesh(geometry, [paperEdge, paperEdge, paperEdge, paperEdge, ink, paperBack]);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
      }

      float(paper(1, 1.65, 2.2), [-1.65, 1.75, -1.2], [-0.2, 0.6, 0.32]);
      float(paper(0, 2.65, 3.5), [0.6, 0.1, 0.2], [0.17, -0.4, -0.2]);
      float(paper(2, 1.7, 2.25), [1.75, -1.65, 0.6], [-0.15, -0.65, 0.23]);

      function text(value: string, size: number, material = gold) {
        const geometry = new TextGeometry(value, {
          font, size, depth: 0.14, curveSegments: 8,
          bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.016, bevelSegments: 3,
        });
        geometries.add(geometry);
        geometry.computeBoundingBox();
        if (geometry.boundingBox) geometry.translate(-geometry.boundingBox.max.x / 2, -size / 2, 0);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = true;
        return mesh;
      }

      const equation = new THREE.Group();
      equation.add(text("E = mc", 0.47));
      const exponent = text("2", 0.27);
      exponent.position.set(1.03, 0.25, 0);
      equation.add(exponent);
      float(equation, [1.35, 2.45, 0.8], [0.1, -0.25, -0.08]);
      float(text("f(x)", 0.52, lavender), [-1.65, -2.4, 0.8], [0.15, 0.25, -0.18]);
      float(text("π", 0.7, lavender), [2.75, 0.5, 0.5], [0.15, -0.4, 0.1], true);

      const sigma = new THREE.Shape();
      const points = [[0.55, 0.65], [-0.55, 0.65], [-0.55, 0.46], [0, 0], [-0.55, -0.46], [-0.55, -0.65], [0.55, -0.65], [0.55, -0.4], [-0.16, -0.4], [0.3, 0], [-0.16, 0.4], [0.55, 0.4]];
      points.forEach(([x, y], i) => i === 0 ? sigma.moveTo(x, y) : sigma.lineTo(x, y));
      sigma.closePath();
      const sigmaGeometry = new THREE.ExtrudeGeometry(sigma, { depth: 0.18, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 3 });
      geometries.add(sigmaGeometry);
      float(new THREE.Mesh(sigmaGeometry, gold), [-2.05, -0.35, 1], [0.1, 0.4, -0.15], true);

      const integralCurve = new THREE.CubicBezierCurve3(
        new THREE.Vector3(-0.32, -0.65, 0), new THREE.Vector3(0.5, -1.15, 0),
        new THREE.Vector3(-0.5, 1.15, 0), new THREE.Vector3(0.32, 0.65, 0),
      );
      const integralGeometry = new THREE.TubeGeometry(integralCurve, 40, 0.08, 12, false);
      geometries.add(integralGeometry);
      float(new THREE.Mesh(integralGeometry, lavender), [-0.25, -1.65, 1.4], [0.12, -0.4, 0.12]);

      scene.add(new THREE.HemisphereLight(0xfff2df, 0x51416b, 2.3));
      const key = new THREE.DirectionalLight(0xffe6cb, 3.5);
      key.position.set(-3, 5, 7);
      key.castShadow = true;
      disposeShadows.push(() => key.shadow.dispose());
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.left = key.shadow.camera.bottom = -5;
      key.shadow.camera.right = key.shadow.camera.top = 5;
      key.shadow.normalBias = 0.035;
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xd0bbff, 3);
      rim.position.set(4, 1, -2);
      scene.add(rim);

      function render(time: number) {
        frame = 0;
        if (disposed || pausedRef.current || !visible || document.hidden || contextLost) return;
        elapsed += lastTime ? Math.min((time - lastTime) / 1000, 0.04) : 0;
        lastTime = time;
        objects.forEach(({ object, position, rotation, phase, turn }) => {
          object.position.y = position.y + Math.sin(elapsed * 0.65 + phase) * 0.18;
          object.position.x = position.x + Math.cos(elapsed * 0.4 + phase) * 0.08;
          object.rotation.x = rotation.x + Math.sin(elapsed * 0.42 + phase) * 0.14;
          object.rotation.y = rotation.y + (Math.sin(elapsed * 0.38 + phase) * (turn ? 0.7 : 0.38));
          object.rotation.z = rotation.z + Math.cos(elapsed * 0.48 + phase) * 0.08;
        });
        composition.rotation.y += (pointer.x * 0.28 - composition.rotation.y) * 0.035;
        composition.rotation.x += (pointer.y * 0.16 - composition.rotation.x) * 0.035;
        renderer.render(scene, camera);
        frame = requestAnimationFrame(render);
      }

      function reconcile() {
        cancelAnimationFrame(frame);
        frame = 0;
        lastTime = 0;
        if (!disposed && !contextLost && visible && !document.hidden && !pausedRef.current) {
          frame = requestAnimationFrame(render);
        }
        element?.setAttribute("data-animating", frame ? "true" : "false");
      }

      function resize() {
        if (!element || contextLost) return;
        const { width, height } = element.getBoundingClientRect();
        if (!width || !height) return;
        renderer.setSize(width, height);
        camera.aspect = width / height;
        // Keep the complete floating composition in view on narrow canvases.
        camera.position.z = Math.max(12, 7.7 / camera.aspect);
        camera.updateProjectionMatrix();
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
    return () => { disposed = true; abort.abort(); release?.(); };
  }, []);

  return <div ref={host} className="research-scene" data-scene={status} aria-hidden="true" />;
}
