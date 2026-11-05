"use client";

import { useEffect, useRef } from "react";
import type { BufferGeometry, Material } from "three";
import { lossAt, lossGradient } from "../lib/gradient-descent";

const VALLEY_OFFSET = -0.9;
const BALL_RADIUS = 0.36;
const BOUND_X = 4.8;
const BOUND_Z = 3.3;
const GRAVITY = 9;
const TRAIL_POINTS = 90;

/** A cosine palette (magenta → violet → blue → cyan → amber), shared by the orb, its rim, the trail, and the valley glow. */
const PALETTE_GLSL = /* glsl */ `
  vec3 palette(float t) {
    return vec3(0.55, 0.42, 0.62) + vec3(0.45, 0.42, 0.38) * cos(6.28318 * (vec3(1.0, 1.0, 1.0) * t + vec3(0.0, 0.33, 0.62)));
  }
`;

/**
 * The gradient-descent valley from the original hero, now drawn as a field of points. A glowing particle orb rolls
 * on the exact loss surface (lossAt / lossGradient): moving the pointer tilts the valley, gravity pulls the orb
 * downhill, and it rebounds off the valley's rim, leaving a short descent trail.
 */
export default function DescentOrbScene({ paused }: { paused: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(paused);
  const wakeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    pausedRef.current = paused;
    wakeRef.current?.();
  }, [paused]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let disposed = false;
    let release: (() => void) | undefined;

    async function initialize() {
      const THREE = await import("three");
      if (disposed || !element) return;
      let renderer: InstanceType<typeof THREE.WebGLRenderer>;
      try {
        renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      } catch {
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
      renderer.setClearColor(0x000000, 0);
      element.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 60);
      const valley = new THREE.Group();
      scene.add(valley);
      const geometries = new Set<BufferGeometry>();
      const materials = new Set<Material>();
      const ball = new THREE.Vector3(2.6, 0, 1.4);
      const uniforms = { uTime: { value: 0 }, uBall: { value: new THREE.Vector3() }, uPixel: { value: renderer.getPixelRatio() } };

      // Valley: a dot grid on the loss surface, faintly lit where the orb rolls.
      const columns = 120;
      const rows = 84;
      const points = new Float32Array(columns * rows * 3);
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const x = -6 + (column / (columns - 1)) * 12;
          const z = -4.2 + (row / (rows - 1)) * 8.4;
          const index = (row * columns + column) * 3;
          points[index] = x;
          points[index + 1] = lossAt({ x, z }) + VALLEY_OFFSET;
          points[index + 2] = z;
        }
      }
      const valleyGeometry = new THREE.BufferGeometry();
      valleyGeometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
      const valleyMaterial = new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          uniform vec3 uBall; uniform float uPixel; varying float vGlow; varying float vFade;
          void main() {
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            float distance = length(position.xz - uBall.xz);
            vGlow = exp(-distance * distance * 0.55);
            vFade = smoothstep(6.2, 3.0, length(position.xz * vec2(0.95, 1.25)));
            gl_PointSize = (1.4 + vGlow * 1.8) * uPixel * (9.0 / -view.z);
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime; varying float vGlow; varying float vFade;
          ${PALETTE_GLSL}
          void main() {
            float d = length(gl_PointCoord - 0.5);
            if (d > 0.5) discard;
            vec3 base = vec3(0.55, 0.56, 0.6) * 0.42;
            vec3 color = base + palette(0.62 + vGlow * 0.25 + uTime * 0.02) * vGlow * 0.9;
            gl_FragColor = vec4(color, (0.35 + vGlow * 0.65) * vFade * smoothstep(0.5, 0.15, d));
          }`,
      });
      geometries.add(valleyGeometry);
      materials.add(valleyMaterial);
      valley.add(new THREE.Points(valleyGeometry, valleyMaterial));

      // Level sets of the same loss, solved numerically and laid on the surface.
      const contourMaterial = new THREE.LineBasicMaterial({ color: 0x8a8d99, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false });
      materials.add(contourMaterial);
      for (const level of [0.18, 0.5, 1.0, 1.7]) {
        const contour = Array.from({ length: 161 }, (_, i) => {
          const angle = (i / 160) * Math.PI * 2;
          let low = 0;
          let high = 7;
          for (let step = 0; step < 18; step += 1) {
            const radius = (low + high) / 2;
            if (lossAt({ x: Math.cos(angle) * radius, z: Math.sin(angle) * radius }) < level) low = radius; else high = radius;
          }
          const x = Math.cos(angle) * high;
          const z = Math.sin(angle) * high;
          return new THREE.Vector3(x, lossAt({ x, z }) + VALLEY_OFFSET + 0.02, z);
        });
        const geometry = new THREE.BufferGeometry().setFromPoints(contour);
        geometries.add(geometry);
        valley.add(new THREE.Line(geometry, contourMaterial));
      }

      // The orb: a Fibonacci sphere of points, bright and iridescent at the rim, dark at the center.
      const orbCount = 1900;
      const sphere = new Float32Array(orbCount * 3);
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < orbCount; i += 1) {
        const y = 1 - (i / (orbCount - 1)) * 2;
        const radius = Math.sqrt(1 - y * y);
        const theta = golden * i;
        sphere[i * 3] = Math.cos(theta) * radius * BALL_RADIUS;
        sphere[i * 3 + 1] = y * BALL_RADIUS;
        sphere[i * 3 + 2] = Math.sin(theta) * radius * BALL_RADIUS;
      }
      const orbGeometry = new THREE.BufferGeometry();
      orbGeometry.setAttribute("position", new THREE.BufferAttribute(sphere, 3));
      const orbMaterial = new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          uniform float uPixel; varying float vRim; varying float vHue;
          void main() {
            vec4 view = modelViewMatrix * vec4(position, 1.0);
            vec3 normal = normalize(normalMatrix * position);
            vRim = pow(1.0 - abs(normal.z), 1.6);
            vHue = atan(normal.y, normal.x) / 6.28318 + normal.z * 0.15;
            gl_PointSize = (1.5 + vRim * 2.2) * uPixel * (10.0 / -view.z);
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uTime; varying float vRim; varying float vHue;
          ${PALETTE_GLSL}
          void main() {
            float d = length(gl_PointCoord - 0.5);
            if (d > 0.5) discard;
            vec3 color = palette(vHue + uTime * 0.04);
            gl_FragColor = vec4(color * (0.6 + vRim * 1.3), (0.34 + vRim * 0.66) * smoothstep(0.5, 0.1, d));
          }`,
      });
      geometries.add(orbGeometry);
      materials.add(orbMaterial);
      const orb = new THREE.Points(orbGeometry, orbMaterial);

      // Rim light and halo: a camera-facing plane shaded as a soft conic-gradient ring.
      const ringGeometry = new THREE.PlaneGeometry(BALL_RADIUS * 4.2, BALL_RADIUS * 4.2);
      const ringMaterial = new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform float uTime; varying vec2 vUv;
          ${PALETTE_GLSL}
          void main() {
            float r = length(vUv) * 4.2;
            float angle = atan(vUv.y, vUv.x) / 6.28318;
            float ring = exp(-pow((r - 1.02) / 0.07, 2.0));
            float halo = exp(-pow((r - 1.0) / 0.45, 2.0)) * 0.22 + exp(-r * r * 0.9) * 0.05;
            float shimmer = 0.7 + 0.3 * sin(angle * 6.28318 * 2.0 + uTime * 0.8);
            vec3 color = palette(angle + uTime * 0.05);
            vec3 core = mix(color, vec3(1.0), 0.45 * ring);
            gl_FragColor = vec4(core * (ring * 1.5 * shimmer + halo), clamp(ring + halo, 0.0, 1.0));
          }`,
      });
      geometries.add(ringGeometry);
      materials.add(ringMaterial);
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      const orbGroup = new THREE.Group();
      orbGroup.add(orb);
      valley.add(orbGroup);
      scene.add(ring);

      // Descent trail.
      const trailPositions = new Float32Array(TRAIL_POINTS * 3);
      const trailAlpha = new Float32Array(TRAIL_POINTS);
      for (let i = 0; i < TRAIL_POINTS; i += 1) trailAlpha[i] = i / (TRAIL_POINTS - 1);
      const trailGeometry = new THREE.BufferGeometry();
      trailGeometry.setAttribute("position", new THREE.BufferAttribute(trailPositions, 3));
      trailGeometry.setAttribute("alpha", new THREE.BufferAttribute(trailAlpha, 1));
      const trailMaterial = new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `attribute float alpha; varying float vAlpha; void main() { vAlpha = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */ `uniform float uTime; varying float vAlpha; ${PALETTE_GLSL} void main() { gl_FragColor = vec4(palette(0.7 + vAlpha * 0.3 + uTime * 0.03), vAlpha * vAlpha * 0.55); }`,
      });
      geometries.add(trailGeometry);
      materials.add(trailMaterial);
      valley.add(new THREE.Line(trailGeometry, trailMaterial));

      const velocity = new THREE.Vector2(-0.6, 0.4);
      let hop = 0;
      let hopVelocity = 0;
      const pointer = { x: 0, y: 0, tx: 0, ty: 0, lastMove: -10 };
      const inverse = new THREE.Quaternion();
      const gravity = new THREE.Vector3();
      const spinAxis = new THREE.Vector3();
      const spin = new THREE.Quaternion();
      const worldBall = new THREE.Vector3();
      let frame = 0;
      let visible = true;
      let last = performance.now();
      let time = 0;

      function surfaceY(x: number, z: number) { return lossAt({ x, z }) + VALLEY_OFFSET; }
      for (let i = 0; i < TRAIL_POINTS; i += 1) {
        trailPositions[i * 3] = ball.x; trailPositions[i * 3 + 1] = surfaceY(ball.x, ball.z) + 0.04; trailPositions[i * 3 + 2] = ball.z;
      }

      function step(delta: number) {
        // Tilt follows the pointer; when it rests, the valley sways on its own so the orb keeps exploring.
        const idle = time - pointer.lastMove > 3.5;
        const targetX = idle ? Math.sin(time * 0.37) * 0.55 : pointer.tx;
        const targetY = idle ? Math.cos(time * 0.29) * 0.45 : pointer.ty;
        pointer.x += (targetX - pointer.x) * Math.min(1, delta * 2.4);
        pointer.y += (targetY - pointer.y) * Math.min(1, delta * 2.4);
        valley.rotation.x = 0.04 + pointer.y * 0.3;
        valley.rotation.z = -pointer.x * 0.36;

        // Gravity in the valley's own frame, projected onto the surface: a = g_xz + g_y · ∇loss.
        inverse.copy(valley.quaternion).invert();
        gravity.set(0, -GRAVITY, 0).applyQuaternion(inverse);
        const slope = lossGradient({ x: ball.x, z: ball.z });
        velocity.x += (gravity.x + gravity.y * slope.x) * delta;
        velocity.y += (gravity.z + gravity.y * slope.z) * delta;
        velocity.multiplyScalar(1 - Math.min(0.9, delta * 0.32));
        ball.x += velocity.x * delta;
        ball.z += velocity.y * delta;

        // Rebound off the elliptical rim; a hard hit makes the orb hop.
        const ex = ball.x / BOUND_X;
        const ez = ball.z / BOUND_Z;
        const reach = ex * ex + ez * ez;
        if (reach > 1) {
          const scale = 1 / Math.sqrt(reach);
          ball.x *= scale;
          ball.z *= scale;
          const nx = ball.x / (BOUND_X * BOUND_X);
          const nz = ball.z / (BOUND_Z * BOUND_Z);
          const length = Math.hypot(nx, nz) || 1;
          const dot = (velocity.x * nx + velocity.y * nz) / length;
          if (dot > 0) {
            velocity.x -= 1.72 * dot * (nx / length);
            velocity.y -= 1.72 * dot * (nz / length);
            hopVelocity = Math.max(hopVelocity, Math.min(3.2, dot * 0.9));
          }
        }
        hopVelocity -= GRAVITY * 1.6 * delta;
        hop += hopVelocity * delta;
        if (hop < 0) { hop = 0; hopVelocity = Math.abs(hopVelocity) > 0.6 ? -hopVelocity * 0.42 : 0; }

        orbGroup.position.set(ball.x, surfaceY(ball.x, ball.z) + BALL_RADIUS + hop, ball.z);
        const speed = velocity.length();
        if (speed > 0.0001) {
          spinAxis.set(velocity.y, 0, -velocity.x).normalize();
          spin.setFromAxisAngle(spinAxis, (speed * delta) / BALL_RADIUS);
          orb.quaternion.premultiply(spin);
        }
        uniforms.uBall.value.set(ball.x, 0, ball.z);

        trailPositions.copyWithin(0, 3);
        const tail = (TRAIL_POINTS - 1) * 3;
        trailPositions[tail] = ball.x; trailPositions[tail + 1] = surfaceY(ball.x, ball.z) + 0.04; trailPositions[tail + 2] = ball.z;
        trailGeometry.attributes.position.needsUpdate = true;
      }

      function place() {
        orbGroup.getWorldPosition(worldBall);
        ring.position.copy(worldBall);
        ring.quaternion.copy(camera.quaternion);
      }

      function render(now: number) {
        frame = 0;
        const still = pausedRef.current;
        const delta = still ? 0 : Math.min(0.033, (now - last) / 1000);
        last = now;
        time += delta;
        uniforms.uTime.value = time;
        if (!still) step(delta);
        else { orbGroup.position.set(ball.x, surfaceY(ball.x, ball.z) + BALL_RADIUS, ball.z); uniforms.uBall.value.set(ball.x, 0, ball.z); }
        place();
        renderer.render(scene, camera);
        if (!still && visible && !document.hidden) frame = requestAnimationFrame(render);
      }
      function wake() {
        if (!frame && visible && !document.hidden) { last = performance.now(); frame = requestAnimationFrame(render); }
      }
      wakeRef.current = wake;

      function resize() {
        const width = element!.clientWidth || window.innerWidth;
        const height = element!.clientHeight || window.innerHeight;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        const distance = width < 700 ? 15.5 : 11.5;
        // Look above the valley so it settles into the lower part of the hero, under the headline and buttons.
        camera.position.set(0, distance * 0.52, distance * 0.86);
        camera.lookAt(0, 2.25, 0);
        camera.updateProjectionMatrix();
        uniforms.uPixel.value = renderer.getPixelRatio();
      }

      function onPointer(event: PointerEvent) {
        if (event.pointerType === "touch") return;
        pointer.tx = (event.clientX / window.innerWidth) * 2 - 1;
        pointer.ty = (event.clientY / window.innerHeight) * 2 - 1;
        pointer.lastMove = time;
        wake();
      }
      const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); });
      observer.observe(element);
      const resizeObserver = new ResizeObserver(() => { resize(); wake(); });
      resizeObserver.observe(element);
      window.addEventListener("pointermove", onPointer, { passive: true });
      document.addEventListener("visibilitychange", wake);
      resize();
      wake();

      release = () => {
        cancelAnimationFrame(frame);
        observer.disconnect();
        resizeObserver.disconnect();
        window.removeEventListener("pointermove", onPointer);
        document.removeEventListener("visibilitychange", wake);
        wakeRef.current = null;
        geometries.forEach((item) => item.dispose());
        materials.forEach((item) => item.dispose());
        renderer.dispose();
        renderer.domElement.remove();
      };
    }

    void initialize();
    return () => { disposed = true; release?.(); };
  }, []);

  return <div ref={host} className="descent-scene" aria-hidden="true" />;
}
