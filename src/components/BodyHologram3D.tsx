'use client';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { MUSCLE_LABELS } from '@/lib/gym/catalog';
import type { MuscleGroup, MuscleReadiness } from '@/types/vitalis';

export interface BodyHologramProps {
  recoveryScore: number | null | undefined;
  sleepPerformance: number | null | undefined;
  bpm: number;
  isLiveBpm: boolean;
  liveZoneColor?: string | null;
  hydrationRatio: number;
  muscleReadiness: Record<MuscleGroup, MuscleReadiness>;
  selectedMuscle: MuscleGroup | null;
  onSelectMuscle: (group: MuscleGroup | null) => void;
  className?: string;
}

const MUSCLE_GROUPS: MuscleGroup[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs'];

const RECOVERY_EMERALD = '#10b981';
const RECOVERY_AMBER = '#f59e0b';
const RECOVERY_CRIMSON = '#ef4444';
const HYDRATION_CYAN = '#22d3ee';
const FRESH_CYAN = '#67e8f9';

interface LiveHologramState {
  recoveryScore: number | null | undefined;
  sleepPerformance: number | null | undefined;
  bpm: number;
  isLiveBpm: boolean;
  liveZoneColor: string | null | undefined;
  hydrationRatio: number;
  muscleReadiness: Record<MuscleGroup, MuscleReadiness>;
  selectedMuscle: MuscleGroup | null;
}

interface MuscleVisual {
  fill: THREE.MeshPhongMaterial;
  wire: THREE.MeshBasicMaterial;
  rim: THREE.ShaderMaterial;
}

function isMuscleGroup(value: unknown): value is MuscleGroup {
  return (
    value === 'chest' ||
    value === 'back' ||
    value === 'shoulders' ||
    value === 'arms' ||
    value === 'core' ||
    value === 'legs'
  );
}

function recoveryTint(score: number | null | undefined): string {
  if (score == null || Number.isNaN(score)) return HYDRATION_CYAN;
  if (score >= 67) return RECOVERY_EMERALD;
  if (score >= 34) return RECOVERY_AMBER;
  return RECOVERY_CRIMSON;
}

function readinessTint(readiness: number): string {
  if (readiness >= 75) return FRESH_CYAN;
  if (readiness >= 48) return RECOVERY_AMBER;
  return RECOVERY_CRIMSON;
}

function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function heartbeatEnvelope(elapsed: number, bpm: number): number {
  const safeBpm = bpm > 20 && bpm < 240 ? bpm : 60;
  const period = 60 / safeBpm;
  const phase = (elapsed % period) / period;
  const lub = Math.exp(-((phase - 0.07) ** 2) / 0.00155);
  const dub = 0.64 * Math.exp(-((phase - 0.205) ** 2) / 0.00135);
  return lub + dub;
}

function readMuscleGroup(object: THREE.Object3D): MuscleGroup | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    const tagged: unknown = current.userData.muscleGroup;
    if (isMuscleGroup(tagged)) return tagged;
    current = current.parent;
  }
  return null;
}

function detectWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('webgl2') || probe.getContext('webgl'));
  } catch {
    return false;
  }
}

function createRimMaterial(color: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: 0.92 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewDir)), 0.0), 2.35);
        gl_FragColor = vec4(uColor, fresnel * uIntensity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

function createFillMaterial(color: string, opacity: number): THREE.MeshPhongMaterial {
  return new THREE.MeshPhongMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.42,
    shininess: 48,
    specular: new THREE.Color('#67e8f9'),
    transparent: true,
    opacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

function createWireMaterial(color: string): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    wireframe: true,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
}

export function BodyHologram3D({
  recoveryScore,
  sleepPerformance,
  bpm,
  isLiveBpm,
  liveZoneColor,
  hydrationRatio,
  muscleReadiness,
  selectedMuscle,
  onSelectMuscle,
  className,
}: BodyHologramProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const liveRef = useRef<LiveHologramState>({
    recoveryScore,
    sleepPerformance,
    bpm,
    isLiveBpm,
    liveZoneColor,
    hydrationRatio,
    muscleReadiness,
    selectedMuscle,
  });
  const onSelectRef = useRef(onSelectMuscle);
  const [webglFailed, setWebglFailed] = useState(false);
  const [hoveredMuscle, setHoveredMuscle] = useState<MuscleGroup | null>(null);

  useEffect(() => {
    liveRef.current = {
      recoveryScore,
      sleepPerformance,
      bpm,
      isLiveBpm,
      liveZoneColor,
      hydrationRatio,
      muscleReadiness,
      selectedMuscle,
    };
    onSelectRef.current = onSelectMuscle;
  }, [
    recoveryScore,
    sleepPerformance,
    bpm,
    isLiveBpm,
    liveZoneColor,
    hydrationRatio,
    muscleReadiness,
    selectedMuscle,
    onSelectMuscle,
  ]);

  useEffect(() => {
    const host = canvasHostRef.current;
    const container = containerRef.current;
    if (!host || !container) return;

    if (!detectWebGL()) {
      queueMicrotask(() => {
        setWebglFailed(true);
      });
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      queueMicrotask(() => setWebglFailed(true));
      return;
    }

    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const trackGeo = <T extends THREE.BufferGeometry>(geometry: T): T => {
      geometries.add(geometry);
      return geometry;
    };
    const trackMat = <T extends THREE.Material>(material: T): T => {
      materials.add(material);
      return material;
    };

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 40);
    camera.position.set(0, 0.18, 3.55);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    host.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0x9ae6ff, 0.42));
    const keyLight = new THREE.PointLight(0x67e8f9, 18, 12, 2);
    keyLight.position.set(1.4, 1.8, 2.2);
    scene.add(keyLight);
    const fillLight = new THREE.PointLight(0x10b981, 12, 12, 2);
    fillLight.position.set(-1.6, 0.4, 1.6);
    scene.add(fillLight);
    const rimLight = new THREE.PointLight(0x22d3ee, 10, 10, 2);
    rimLight.position.set(0, 1.2, -2.1);
    scene.add(rimLight);

    const bodyRoot = new THREE.Group();
    bodyRoot.position.y = -0.08;
    scene.add(bodyRoot);

    const muscleVisuals = new Map<MuscleGroup, MuscleVisual[]>();
    const muscleMeshes: THREE.Mesh[] = [];
    const bodyAuraVisuals: MuscleVisual[] = [];

    const registerMuscle = (group: MuscleGroup, visual: MuscleVisual, mesh: THREE.Mesh) => {
      const list = muscleVisuals.get(group) ?? [];
      list.push(visual);
      muscleVisuals.set(group, list);
      mesh.userData.muscleGroup = group;
      muscleMeshes.push(mesh);
    };

    const addHoloPart = (
      geometry: THREE.BufferGeometry,
      color: string,
      options: {
        position?: THREE.Vector3;
        quaternion?: THREE.Quaternion;
        scale?: THREE.Vector3;
        muscleGroup?: MuscleGroup;
        opacity?: number;
      } = {},
    ): THREE.Group => {
      const group = new THREE.Group();
      if (options.position) group.position.copy(options.position);
      if (options.quaternion) group.quaternion.copy(options.quaternion);
      if (options.scale) group.scale.copy(options.scale);
      if (options.muscleGroup) group.userData.muscleGroup = options.muscleGroup;

      const fill = trackMat(createFillMaterial(color, options.opacity ?? 0.28));
      const wire = trackMat(createWireMaterial(color));
      const rim = trackMat(createRimMaterial(color));
      if (!options.muscleGroup) {
        bodyAuraVisuals.push({ fill, wire, rim });
      }

      const mesh = new THREE.Mesh(geometry, fill);
      const wireMesh = new THREE.Mesh(geometry, wire);
      const rimMesh = new THREE.Mesh(geometry, rim);
      rimMesh.scale.setScalar(1.035);
      mesh.renderOrder = 2;
      wireMesh.renderOrder = 3;
      rimMesh.renderOrder = 4;
      group.add(mesh, wireMesh, rimMesh);

      if (options.muscleGroup) {
        registerMuscle(options.muscleGroup, { fill, wire, rim }, mesh);
        wireMesh.userData.muscleGroup = options.muscleGroup;
        rimMesh.userData.muscleGroup = options.muscleGroup;
      }

      bodyRoot.add(group);
      return group;
    };

    const addCapsuleBetween = (
      radius: number,
      start: THREE.Vector3,
      end: THREE.Vector3,
      color: string,
      muscleGroup?: MuscleGroup,
    ) => {
      const direction = new THREE.Vector3().subVectors(end, start);
      const length = Math.max(0.04, direction.length());
      const geometry = trackGeo(
        new THREE.CapsuleGeometry(radius, Math.max(0.02, length - radius * 2), 8, 16),
      );
      const position = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
      const quaternion = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        direction.clone().normalize(),
      );
      addHoloPart(geometry, color, { position, quaternion, muscleGroup });
    };

    const initialAura = recoveryTint(liveRef.current.recoveryScore);

    const torsoPoints = [
      new THREE.Vector2(0.045, 1.3),
      new THREE.Vector2(0.09, 1.26),
      new THREE.Vector2(0.2, 1.16),
      new THREE.Vector2(0.225, 1.04),
      new THREE.Vector2(0.2, 0.92),
      new THREE.Vector2(0.155, 0.8),
      new THREE.Vector2(0.175, 0.7),
      new THREE.Vector2(0.16, 0.62),
      new THREE.Vector2(0.08, 0.56),
    ];
    addHoloPart(trackGeo(new THREE.LatheGeometry(torsoPoints, 36)), initialAura, { opacity: 0.22 });

    addHoloPart(trackGeo(new THREE.SphereGeometry(0.128, 32, 24)), initialAura, {
      position: new THREE.Vector3(0, 1.5, 0),
      scale: new THREE.Vector3(0.92, 1.08, 0.96),
    });
    addHoloPart(trackGeo(new THREE.CylinderGeometry(0.052, 0.062, 0.12, 18)), initialAura, {
      position: new THREE.Vector3(0, 1.34, 0),
    });

    addHoloPart(trackGeo(new THREE.SphereGeometry(0.09, 24, 18)), initialAura, {
      position: new THREE.Vector3(-0.085, 1.16, 0.105),
      scale: new THREE.Vector3(1.15, 0.72, 0.62),
      muscleGroup: 'chest',
    });
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.09, 24, 18)), initialAura, {
      position: new THREE.Vector3(0.085, 1.16, 0.105),
      scale: new THREE.Vector3(1.15, 0.72, 0.62),
      muscleGroup: 'chest',
    });

    addHoloPart(trackGeo(new THREE.SphereGeometry(0.1, 24, 18)), initialAura, {
      position: new THREE.Vector3(-0.13, 1.08, -0.09),
      scale: new THREE.Vector3(0.85, 1.15, 0.55),
      muscleGroup: 'back',
    });
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.1, 24, 18)), initialAura, {
      position: new THREE.Vector3(0.13, 1.08, -0.09),
      scale: new THREE.Vector3(0.85, 1.15, 0.55),
      muscleGroup: 'back',
    });
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.11, 20, 16)), initialAura, {
      position: new THREE.Vector3(0, 1.2, -0.1),
      scale: new THREE.Vector3(1.35, 0.7, 0.45),
      muscleGroup: 'back',
    });

    addHoloPart(trackGeo(new THREE.SphereGeometry(0.078, 22, 16)), initialAura, {
      position: new THREE.Vector3(-0.255, 1.2, 0.01),
      scale: new THREE.Vector3(1.05, 0.82, 0.9),
      muscleGroup: 'shoulders',
    });
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.078, 22, 16)), initialAura, {
      position: new THREE.Vector3(0.255, 1.2, 0.01),
      scale: new THREE.Vector3(1.05, 0.82, 0.9),
      muscleGroup: 'shoulders',
    });

    addCapsuleBetween(
      0.048,
      new THREE.Vector3(-0.28, 1.14, 0.01),
      new THREE.Vector3(-0.34, 0.9, 0.03),
      initialAura,
      'arms',
    );
    addCapsuleBetween(
      0.048,
      new THREE.Vector3(0.28, 1.14, 0.01),
      new THREE.Vector3(0.34, 0.9, 0.03),
      initialAura,
      'arms',
    );
    addCapsuleBetween(
      0.038,
      new THREE.Vector3(-0.345, 0.88, 0.03),
      new THREE.Vector3(-0.37, 0.64, 0.06),
      initialAura,
      'arms',
    );
    addCapsuleBetween(
      0.038,
      new THREE.Vector3(0.345, 0.88, 0.03),
      new THREE.Vector3(0.37, 0.64, 0.06),
      initialAura,
      'arms',
    );
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.034, 16, 12)), initialAura, {
      position: new THREE.Vector3(-0.375, 0.6, 0.07),
      scale: new THREE.Vector3(0.85, 1.15, 0.55),
      muscleGroup: 'arms',
    });
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.034, 16, 12)), initialAura, {
      position: new THREE.Vector3(0.375, 0.6, 0.07),
      scale: new THREE.Vector3(0.85, 1.15, 0.55),
      muscleGroup: 'arms',
    });

    const absRows = [1.04, 0.96, 0.88];
    for (const y of absRows) {
      addHoloPart(trackGeo(new THREE.SphereGeometry(0.042, 16, 12)), initialAura, {
        position: new THREE.Vector3(-0.042, y, 0.145),
        scale: new THREE.Vector3(1.05, 0.72, 0.42),
        muscleGroup: 'core',
      });
      addHoloPart(trackGeo(new THREE.SphereGeometry(0.042, 16, 12)), initialAura, {
        position: new THREE.Vector3(0.042, y, 0.145),
        scale: new THREE.Vector3(1.05, 0.72, 0.42),
        muscleGroup: 'core',
      });
    }

    addHoloPart(trackGeo(new THREE.SphereGeometry(0.13, 22, 16)), initialAura, {
      position: new THREE.Vector3(0, 0.68, 0),
      scale: new THREE.Vector3(1.25, 0.62, 0.85),
    });

    addCapsuleBetween(
      0.07,
      new THREE.Vector3(-0.095, 0.62, 0.02),
      new THREE.Vector3(-0.11, 0.28, 0.03),
      initialAura,
      'legs',
    );
    addCapsuleBetween(
      0.07,
      new THREE.Vector3(0.095, 0.62, 0.02),
      new THREE.Vector3(0.11, 0.28, 0.03),
      initialAura,
      'legs',
    );
    addCapsuleBetween(
      0.052,
      new THREE.Vector3(-0.11, 0.26, 0.02),
      new THREE.Vector3(-0.105, 0.02, 0.01),
      initialAura,
      'legs',
    );
    addCapsuleBetween(
      0.052,
      new THREE.Vector3(0.11, 0.26, 0.02),
      new THREE.Vector3(0.105, 0.02, 0.01),
      initialAura,
      'legs',
    );
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.05, 16, 12)), initialAura, {
      position: new THREE.Vector3(-0.105, -0.02, 0.07),
      scale: new THREE.Vector3(0.85, 0.42, 1.55),
    });
    addHoloPart(trackGeo(new THREE.SphereGeometry(0.05, 16, 12)), initialAura, {
      position: new THREE.Vector3(0.105, -0.02, 0.07),
      scale: new THREE.Vector3(0.85, 0.42, 1.55),
    });

    const haloGeo = trackGeo(new THREE.TorusGeometry(0.2, 0.008, 10, 64));
    const haloMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: HYDRATION_CYAN,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.rotation.x = Math.PI / 2.15;
    halo.position.set(0, 1.58, 0);
    bodyRoot.add(halo);

    const haloGlowGeo = trackGeo(new THREE.TorusGeometry(0.215, 0.018, 10, 64));
    const haloGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: HYDRATION_CYAN,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const haloGlow = new THREE.Mesh(haloGlowGeo, haloGlowMat);
    haloGlow.rotation.x = Math.PI / 2.15;
    haloGlow.position.set(0, 1.58, 0);
    bodyRoot.add(haloGlow);

    const heartGeo = trackGeo(new THREE.SphereGeometry(0.038, 20, 16));
    const heartMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: RECOVERY_CRIMSON,
        emissive: RECOVERY_CRIMSON,
        emissiveIntensity: 1.4,
        transparent: true,
        opacity: 0.95,
        roughness: 0.25,
        metalness: 0.1,
      }),
    );
    const heart = new THREE.Mesh(heartGeo, heartMat);
    heart.position.set(-0.055, 1.145, 0.09);
    bodyRoot.add(heart);

    const heartGlowGeo = trackGeo(new THREE.SphereGeometry(0.07, 18, 14));
    const heartGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: RECOVERY_CRIMSON,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const heartGlow = new THREE.Mesh(heartGlowGeo, heartGlowMat);
    heartGlow.position.copy(heart.position);
    bodyRoot.add(heartGlow);

    const heartLight = new THREE.PointLight(0xef4444, 2.4, 1.4, 2);
    heartLight.position.copy(heart.position);
    bodyRoot.add(heartLight);

    const scannerGeo = trackGeo(new THREE.PlaneGeometry(1.15, 0.018));
    const scannerMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: initialAura,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const scanner = new THREE.Mesh(scannerGeo, scannerMat);
    scanner.rotation.x = Math.PI / 2;
    bodyRoot.add(scanner);

    const ringGroup = new THREE.Group();
    ringGroup.position.y = -0.08;
    scene.add(ringGroup);
    const ringMaterials: THREE.MeshBasicMaterial[] = [];
    const ringRadii = [0.42, 0.62, 0.84];
    for (const radius of ringRadii) {
      const ringMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: initialAura,
          transparent: true,
          opacity: 0.38,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      ringMaterials.push(ringMat);
      const ring = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(radius, 0.006, 8, 80)), ringMat);
      ring.rotation.x = Math.PI / 2;
      ringGroup.add(ring);
    }

    let hydrationArc: THREE.Mesh | null = null;
    let hydrationArcGeo: THREE.BufferGeometry | null = null;
    const hydrationMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: HYDRATION_CYAN,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    let lastHydrationRatio = -1;

    const rebuildHydrationArc = (ratio: number) => {
      const clamped = clamp01(ratio);
      if (Math.abs(clamped - lastHydrationRatio) < 0.005 && hydrationArc) return;
      lastHydrationRatio = clamped;
      if (hydrationArc) {
        ringGroup.remove(hydrationArc);
      }
      if (hydrationArcGeo) {
        geometries.delete(hydrationArcGeo);
        hydrationArcGeo.dispose();
      }
      const theta = Math.max(0.08, clamped * Math.PI * 1.72);
      hydrationArcGeo = trackGeo(new THREE.TorusGeometry(0.74, 0.014, 10, 80, theta));
      hydrationArc = new THREE.Mesh(hydrationArcGeo, hydrationMat);
      hydrationArc.rotation.x = Math.PI / 2;
      hydrationArc.rotation.z = -Math.PI * 0.86;
      ringGroup.add(hydrationArc);
    };
    rebuildHydrationArc(liveRef.current.hydrationRatio);

    const particleCount = 220;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleSpeeds = new Float32Array(particleCount);
    for (let i = 0; i < particleCount; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 0.35 + Math.random() * 0.85;
      particlePositions[i * 3] = Math.cos(angle) * radius;
      particlePositions[i * 3 + 1] = -0.1 + Math.random() * 1.85;
      particlePositions[i * 3 + 2] = Math.sin(angle) * radius;
      particleSpeeds[i] = 0.08 + Math.random() * 0.18;
    }
    const particleGeo = trackGeo(new THREE.BufferGeometry());
    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    const particleMat = trackMat(
      new THREE.PointsMaterial({
        color: HYDRATION_CYAN,
        size: 0.018,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const particles = new THREE.Points(particleGeo, particleMat);
    scene.add(particles);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let hovered: MuscleGroup | null = null;
    let dragging = false;
    let pointerMoved = false;
    let lastX = 0;
    let lastY = 0;
    let targetRotY = 0.35;
    let targetRotX = 0.04;
    let currentRotY = 0.35;
    let currentRotX = 0.04;
    let idleAt = performance.now();
    let raf = 0;
    const clock = new THREE.Clock();

    const resize = () => {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    resize();
    const resizeObserver = new ResizeObserver(() => {
      resize();
    });
    resizeObserver.observe(host);

    const setPointerFromEvent = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickMuscle = (): MuscleGroup | null => {
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(muscleMeshes, false);
      for (const hit of hits) {
        const group = readMuscleGroup(hit.object);
        if (group) return group;
      }
      return null;
    };

    const onPointerDown = (event: PointerEvent) => {
      dragging = true;
      pointerMoved = false;
      lastX = event.clientX;
      lastY = event.clientY;
      idleAt = performance.now();
      renderer.domElement.setPointerCapture(event.pointerId);
    };

    const onPointerMove = (event: PointerEvent) => {
      setPointerFromEvent(event);
      if (dragging) {
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        if (Math.abs(dx) + Math.abs(dy) > 3) pointerMoved = true;
        targetRotY += dx * 0.008;
        targetRotX = Math.min(0.28, Math.max(-0.22, targetRotX + dy * 0.004));
        lastX = event.clientX;
        lastY = event.clientY;
        idleAt = performance.now();
      } else {
        const nextHover = pickMuscle();
        if (nextHover !== hovered) {
          hovered = nextHover;
          setHoveredMuscle(nextHover);
          renderer.domElement.style.cursor = nextHover ? 'pointer' : 'grab';
        }
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      if (dragging && !pointerMoved) {
        setPointerFromEvent(event);
        const picked = pickMuscle();
        const current = liveRef.current.selectedMuscle;
        if (picked && picked === current) {
          onSelectRef.current(null);
        } else {
          onSelectRef.current(picked);
        }
      }
      dragging = false;
      idleAt = performance.now();
      if (renderer.domElement.hasPointerCapture(event.pointerId)) {
        renderer.domElement.releasePointerCapture(event.pointerId);
      }
    };

    const onPointerLeave = () => {
      if (hovered) {
        hovered = null;
        setHoveredMuscle(null);
      }
      renderer.domElement.style.cursor = 'grab';
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    const applyColor = (
      material:
        | THREE.MeshPhongMaterial
        | THREE.MeshStandardMaterial
        | THREE.MeshBasicMaterial
        | THREE.ShaderMaterial,
      color: string,
    ) => {
      if (material instanceof THREE.ShaderMaterial) {
        const uniform = material.uniforms.uColor;
        if (uniform && uniform.value instanceof THREE.Color) {
          uniform.value.set(color);
        }
        return;
      }
      material.color.set(color);
      if (material instanceof THREE.MeshPhongMaterial || material instanceof THREE.MeshStandardMaterial) {
        material.emissive.set(color);
      }
    };

    const animate = () => {
      raf = window.requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();
      const live = liveRef.current;
      const aura = recoveryTint(live.recoveryScore);
      const sleep = live.sleepPerformance == null ? 0.35 : clamp01(live.sleepPerformance / 100);
      const beat = heartbeatEnvelope(elapsed, live.bpm);
      const heartColor =
        live.isLiveBpm && live.liveZoneColor ? live.liveZoneColor : live.isLiveBpm ? RECOVERY_CRIMSON : aura;

      currentRotY += (targetRotY - currentRotY) * 0.12;
      currentRotX += (targetRotX - currentRotX) * 0.12;
      if (!dragging && performance.now() - idleAt > 1600) {
        targetRotY += 0.0032;
      }
      bodyRoot.rotation.y = currentRotY;
      bodyRoot.rotation.x = currentRotX;
      bodyRoot.position.y = -0.08 + Math.sin(elapsed * 1.15) * 0.012;

      for (const visual of bodyAuraVisuals) {
        visual.fill.color.set(aura);
        visual.fill.emissive.set(aura);
        visual.wire.color.set(aura);
        applyColor(visual.rim, aura);
      }

      for (const group of MUSCLE_GROUPS) {
        const visuals = muscleVisuals.get(group) ?? [];
        const readiness = live.muscleReadiness[group]?.readiness ?? 70;
        const tint = readinessTint(readiness);
        const selected = live.selectedMuscle === group;
        const isHovered = hovered === group;
        const boost = selected ? 1.55 : isHovered ? 1.28 : 1;
        for (const visual of visuals) {
          visual.fill.color.set(tint);
          visual.fill.emissive.set(tint);
          visual.fill.emissiveIntensity = 0.32 * boost + (selected ? 0.35 : 0);
          visual.fill.opacity = selected ? 0.48 : isHovered ? 0.4 : 0.3;
          visual.wire.color.set(tint);
          visual.wire.opacity = selected ? 0.78 : isHovered ? 0.62 : 0.4;
          applyColor(visual.rim, tint);
          const intensity = visual.rim.uniforms.uIntensity;
          if (intensity) intensity.value = selected ? 1.45 : isHovered ? 1.18 : 0.88;
        }
      }

      scannerMat.color.set(aura);
      for (const ringMat of ringMaterials) {
        ringMat.color.set(aura);
      }
      fillLight.color.set(aura);
      keyLight.color.set(aura);

      const haloPulse = 0.35 + sleep * 0.65 + Math.sin(elapsed * (1.4 + sleep * 1.8)) * 0.12 * sleep;
      haloMat.opacity = 0.28 + haloPulse * 0.62;
      haloGlowMat.opacity = 0.08 + haloPulse * 0.28;
      halo.rotation.z = elapsed * (0.35 + sleep * 0.55);
      haloGlow.rotation.z = -elapsed * (0.22 + sleep * 0.4);
      halo.scale.setScalar(1 + sleep * 0.06 + Math.sin(elapsed * 2.1) * 0.015 * sleep);

      const heartScale = 1 + beat * 0.28;
      heart.scale.setScalar(heartScale);
      heartGlow.scale.setScalar(1 + beat * 0.55);
      heartMat.color.set(heartColor);
      heartMat.emissive.set(heartColor);
      heartMat.emissiveIntensity = 1.05 + beat * 1.35;
      heartGlowMat.color.set(heartColor);
      heartGlowMat.opacity = 0.16 + beat * 0.38;
      heartLight.color.set(heartColor);
      heartLight.intensity = 1.4 + beat * 3.2;

      const scanY = -0.08 + ((elapsed * 0.28) % 1.72);
      scanner.position.set(0, scanY, 0);
      scannerMat.opacity = 0.28 + Math.sin(elapsed * 6) * 0.08;

      ringGroup.rotation.y = elapsed * 0.18;
      rebuildHydrationArc(live.hydrationRatio);
      if (hydrationArc) {
        hydrationArc.rotation.z = -Math.PI * 0.86 + elapsed * 0.12;
      }

      const positions = particleGeo.getAttribute('position');
      if (positions instanceof THREE.BufferAttribute) {
        for (let i = 0; i < particleCount; i += 1) {
          let y = positions.getY(i) + particleSpeeds[i] * 0.012;
          if (y > 1.85) y = -0.12;
          positions.setY(i, y);
        }
        positions.needsUpdate = true;
      }
      particles.rotation.y = elapsed * 0.05;

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
      renderer.dispose();
      if (renderer.domElement.parentElement === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  const aura = recoveryTint(recoveryScore);
  const selectedReadiness = selectedMuscle ? muscleReadiness[selectedMuscle] : null;

  return (
    <div
      ref={containerRef}
      className={`relative isolate min-h-[420px] overflow-hidden rounded-3xl border border-cyan-400/20 bg-[#05080f]/70 shadow-[0_0_80px_rgba(16,185,129,0.12)] ${className ?? ''}`}
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background: `radial-gradient(circle at 50% 42%, ${aura}33, transparent 58%)`,
        }}
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-cyan-400/10 to-transparent" />
      <div className="vitalis-scanline pointer-events-none absolute inset-x-8 top-0 h-16 bg-gradient-to-b from-transparent via-cyan-300/20 to-transparent" />

      <div className="absolute left-4 top-4 z-10 max-w-[70%]">
        <p className="font-mono text-[11px] tracking-[0.28em] text-cyan-200/90">BIO-HOLOGRAM // ACTIVE</p>
        <p className="mt-1 text-xs text-slate-400">Drag to orbit · tap a muscle to inspect</p>
      </div>

      <div ref={canvasHostRef} className="absolute inset-x-0 top-0 bottom-24" />

      {webglFailed ? (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center px-6 text-center">
          <div
            className="mb-4 h-40 w-24 rounded-[40%] border border-cyan-300/40"
            style={{ boxShadow: `0 0 40px ${aura}66` }}
          />
          <p className="font-mono text-xs tracking-[0.22em] text-cyan-200">WEBGL UNAVAILABLE</p>
          <p className="mt-2 max-w-sm text-sm text-slate-400">
            This browser could not start the 3D hologram. Use the muscle pills below to inspect readiness.
          </p>
        </div>
      ) : null}

      {selectedReadiness ? (
        <div className="absolute right-4 top-4 z-10 rounded-2xl border border-white/10 bg-black/40 px-3 py-2 backdrop-blur-md">
          <p className="font-mono text-[10px] tracking-[0.2em] text-slate-400">SELECTED</p>
          <p className="text-sm text-white">{selectedReadiness.label}</p>
          <p className="font-mono text-xs" style={{ color: readinessTint(selectedReadiness.readiness) }}>
            {Math.round(selectedReadiness.readiness)}% · {selectedReadiness.status}
          </p>
        </div>
      ) : hoveredMuscle ? (
        <div className="absolute right-4 top-4 z-10 rounded-2xl border border-white/10 bg-black/40 px-3 py-2 backdrop-blur-md">
          <p className="font-mono text-[10px] tracking-[0.2em] text-slate-400">HOVER</p>
          <p className="text-sm text-white">{MUSCLE_LABELS[hoveredMuscle]}</p>
        </div>
      ) : null}

      <div className="absolute inset-x-3 bottom-3 z-10 flex flex-wrap justify-center gap-2">
        {MUSCLE_GROUPS.map((group) => {
          const item = muscleReadiness[group];
          const readiness = item?.readiness ?? 0;
          const active = selectedMuscle === group;
          return (
            <button
              key={group}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectMuscle(active ? null : group)}
              className={`min-h-[48px] rounded-full border px-3 py-2 font-mono text-[11px] tracking-wide transition ${
                active
                  ? 'border-cyan-300/80 bg-cyan-400/15 text-cyan-100'
                  : 'border-white/10 bg-black/45 text-slate-200 hover:border-cyan-300/40'
              }`}
            >
              <span className="block text-[10px] uppercase tracking-[0.16em] text-slate-400">
                {item?.label ?? MUSCLE_LABELS[group]}
              </span>
              <span style={{ color: readinessTint(readiness) }}>{Math.round(readiness)}%</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default BodyHologram3D;
