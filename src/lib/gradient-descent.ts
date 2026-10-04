export type DescentPoint = { x: number; z: number };

/** A smooth convex loss surface with a shallow, curved valley. */
export function lossAt({ x, z }: DescentPoint): number {
  return 0.095 * x * x + 0.18 * z * z + 0.055 * Math.sin(1.2 * x) * Math.sin(1.2 * z);
}

export function lossGradient({ x, z }: DescentPoint): DescentPoint {
  return {
    x: 0.19 * x + 0.066 * Math.cos(1.2 * x) * Math.sin(1.2 * z),
    z: 0.36 * z + 0.066 * Math.sin(1.2 * x) * Math.cos(1.2 * z),
  };
}

export function traceDescent(start: DescentPoint): DescentPoint[] {
  const points = [{ ...start }];
  for (let step = 0; step < 90; step++) {
    const current = points[points.length - 1];
    const gradient = lossGradient(current);
    points.push({ x: current.x - 0.35 * gradient.x, z: current.z - 0.35 * gradient.z });
  }
  return points;
}
