"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Exponential momentum projection from Apple's Designing Fluid Interfaces (WWDC 2018).
 * Projects where a flicked element will come to rest given its release velocity (px/s).
 */
export function projectMomentum(initialVelocityPxPerSec: number, decelerationRate = 0.996): number {
  return ((initialVelocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
}

/**
 * Progressive rubber-band resistance past a boundary so edges feel soft, never frozen.
 */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  if (dimension <= 0) return 0;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

export function clampWithRubberband(value: number, min: number, max: number, dimension: number): number {
  if (value < min) return min - rubberband(min - value, dimension);
  if (value > max) return max + rubberband(value - max, dimension);
  return value;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export type SpringConfig = {
  /** 1.0 = critically damped (no overshoot), < 1.0 = slight bounce for momentum gestures. */
  dampingRatio?: number;
  /** Approximate settle responsiveness in seconds (lower = snappier). */
  response?: number;
};

/**
 * Converts Apple's designer-friendly (dampingRatio, response) pair into
 * physical spring stiffness and damping coefficients.
 */
function springCoefficients(dampingRatio: number, response: number) {
  const safeResponse = Math.max(0.08, response);
  const omega = (2 * Math.PI) / safeResponse;
  const stiffness = omega * omega;
  const damping = 2 * dampingRatio * omega;
  return { stiffness, damping };
}

/**
 * Interruptible 1D spring that always animates from the live presentation value
 * and preserves velocity across mid-flight target changes.
 */
export function useSpringValue(
  target: number,
  config: SpringConfig = {},
  onRest?: () => void,
) {
  const dampingRatio = config.dampingRatio ?? 1.0;
  const response = config.response ?? 0.34;

  const [value, setValue] = useState(target);
  const stateRef = useRef({ value: target, velocity: 0, target });
  const rafRef = useRef<number | null>(null);
  const onRestRef = useRef(onRest);
  useEffect(() => {
    onRestRef.current = onRest;
  }, [onRest]);

  useEffect(() => {
    stateRef.current.target = target;

    if (prefersReducedMotion()) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      stateRef.current.value = target;
      stateRef.current.velocity = 0;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setValue(target);
        onRestRef.current?.();
      });
      return;
    }

    if (rafRef.current !== null) return;

    let lastTime = performance.now();
    const { stiffness, damping } = springCoefficients(dampingRatio, response);

    const tick = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const s = stateRef.current;
      const displacement = s.value - s.target;
      const springForce = -stiffness * displacement;
      const dampingForce = -damping * s.velocity;
      const acceleration = springForce + dampingForce;

      s.velocity += acceleration * dt;
      s.value += s.velocity * dt;

      const settled =
        Math.abs(s.value - s.target) < 0.001 && Math.abs(s.velocity) < 0.005;

      if (settled) {
        s.value = s.target;
        s.velocity = 0;
        rafRef.current = null;
        setValue(s.target);
        onRestRef.current?.();
        return;
      }

      setValue(s.value);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [target, dampingRatio, response]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  return value;
}

export type Point2D = { x: number; y: number };

/**
 * Independent X and Y springs for 2D direct manipulation with velocity handoff.
 * Decomposing X and Y prevents desync when horizontal and vertical velocities differ.
 */
export function useDraggableSpring2D(boundsRef: React.RefObject<HTMLElement | null>) {
  const [offset, setOffset] = useState<Point2D>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const physicsRef = useRef({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    targetX: 0,
    targetY: 0,
    raf: null as number | null,
  });

  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startOffsetX: number;
    startOffsetY: number;
    samples: Array<{ x: number; y: number; t: number }>;
  } | null>(null);

  const stopSpring = () => {
    if (physicsRef.current.raf !== null) {
      cancelAnimationFrame(physicsRef.current.raf);
      physicsRef.current.raf = null;
    }
  };

  const animateTo = (
    targetX: number,
    targetY: number,
    initialVx = physicsRef.current.vx,
    initialVy = physicsRef.current.vy,
    config: SpringConfig = { dampingRatio: 0.88, response: 0.36 },
  ) => {
    const p = physicsRef.current;
    p.targetX = targetX;
    p.targetY = targetY;
    p.vx = initialVx;
    p.vy = initialVy;

    if (prefersReducedMotion()) {
      stopSpring();
      p.x = targetX;
      p.y = targetY;
      p.vx = 0;
      p.vy = 0;
      setOffset({ x: targetX, y: targetY });
      return;
    }

    if (p.raf !== null) return;

    let lastTime = performance.now();
    const { stiffness, damping } = springCoefficients(
      config.dampingRatio ?? 0.88,
      config.response ?? 0.36,
    );

    const tick = (now: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const ax = -stiffness * (p.x - p.targetX) - damping * p.vx;
      const ay = -stiffness * (p.y - p.targetY) - damping * p.vy;

      p.vx += ax * dt;
      p.vy += ay * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const settled =
        Math.abs(p.x - p.targetX) < 0.25 &&
        Math.abs(p.y - p.targetY) < 0.25 &&
        Math.abs(p.vx) < 2 &&
        Math.abs(p.vy) < 2;

      if (settled) {
        p.x = p.targetX;
        p.y = p.targetY;
        p.vx = 0;
        p.vy = 0;
        p.raf = null;
        setOffset({ x: p.x, y: p.y });
        return;
      }

      setOffset({ x: p.x, y: p.y });
      p.raf = requestAnimationFrame(tick);
    };

    p.raf = requestAnimationFrame(tick);
  };

  useEffect(() => stopSpring, []);

  const getAllowedRange = () => {
    const el = boundsRef.current;
    if (!el || typeof window === "undefined") {
      return { minX: -400, maxX: 80, minY: -300, maxY: 80, width: 400, height: 600 };
    }
    const rect = el.getBoundingClientRect();
    const current = physicsRef.current;
    const baseLeft = rect.left - current.x;
    const baseTop = rect.top - current.y;
    const margin = 12;
    return {
      minX: margin - baseLeft,
      maxX: window.innerWidth - margin - rect.width - baseLeft,
      minY: margin - baseTop,
      maxY: window.innerHeight - margin - rect.height - baseTop,
      width: rect.width,
      height: rect.height,
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, a, input, textarea")) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    stopSpring();
    setIsDragging(true);

    const now = performance.now();
    const p = physicsRef.current;
    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startOffsetX: p.x,
      startOffsetY: p.y,
      samples: [{ x: event.clientX, y: event.clientY, t: now }],
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const dx = event.clientX - drag.startClientX;
    const dy = event.clientY - drag.startClientY;
    const range = getAllowedRange();

    const nextX = clampWithRubberband(drag.startOffsetX + dx, range.minX, range.maxX, range.width);
    const nextY = clampWithRubberband(drag.startOffsetY + dy, range.minY, range.maxY, range.height);

    physicsRef.current.x = nextX;
    physicsRef.current.y = nextY;
    setOffset({ x: nextX, y: nextY });

    const now = performance.now();
    drag.samples.push({ x: event.clientX, y: event.clientY, t: now });
    if (drag.samples.length > 6) drag.samples.shift();
  };

  const endDrag = (event: React.PointerEvent<HTMLElement>, onFlickDismiss?: () => void) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);

    const samples = drag.samples;
    let vx = 0;
    let vy = 0;
    if (samples.length >= 2) {
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = (last.t - first.t) / 1000;
      if (dt > 0.005) {
        vx = (last.x - first.x) / dt;
        vy = (last.y - first.y) / dt;
      }
    }

    const p = physicsRef.current;
    const projectedY = p.y + projectMomentum(vy, 0.994);
    const projectedX = p.x + projectMomentum(vx, 0.994);

    // If the user flicked down/away decisively, dismiss back toward the FAB.
    if (onFlickDismiss && projectedY > 140 && vy > 260) {
      onFlickDismiss();
      return;
    }

    const range = getAllowedRange();
    const clampedX = Math.min(range.maxX, Math.max(range.minX, projectedX));
    const clampedY = Math.min(range.maxY, Math.max(range.minY, projectedY));

    const hadMomentum = Math.hypot(vx, vy) > 180;
    animateTo(clampedX, clampedY, vx, vy, {
      dampingRatio: hadMomentum ? 0.82 : 1.0,
      response: 0.36,
    });
  };

  const resetPosition = () => {
    animateTo(0, 0, 0, 0, { dampingRatio: 1.0, response: 0.32 });
  };

  return {
    offset,
    isDragging,
    resetPosition,
    dragHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
    },
  };
}
