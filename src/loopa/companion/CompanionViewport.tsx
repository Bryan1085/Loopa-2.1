import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { CompanionObjectSummary } from './protocol';

interface CompanionViewportProps {
  objects: CompanionObjectSummary[];
  selectedObjectId: string | null;
  backgroundColor: string;
  backgroundMode: 'default' | 'color' | 'transparent';
  displayMode: 'wireframe' | 'solid' | 'xray' | 'material';
  showGrid: boolean;
  materialProfile: boolean;
  environmentRotation: number;
  environmentIntensity: number;
  className?: string;
}

interface ViewportRuntime {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  scene: THREE.Scene;
  grid: THREE.GridHelper;
  hemiLight: THREE.HemisphereLight;
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  modelGroup: THREE.Group;
  resizeObserver: ResizeObserver;
  modelSignature: string;
  meshes: Map<string, THREE.Mesh>;
  textureCache: Map<string, THREE.Texture>;
  cameraInitialized: boolean;
  cameraInteracted: boolean;
  materialProfile: boolean;
}

function getModelSignature(objects: CompanionObjectSummary[]): string {
  return JSON.stringify(
    objects.map((object) => [
      object.id,
      object.geometryVersion,
      object.visible,
      object.previewPositions?.length ?? 0,
      object.previewIndices?.length ?? 0,
    ]),
  );
}

function disposeModelGroup(group: THREE.Group): void {
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    if (Array.isArray(mesh.material)) {
      for (const material of mesh.material) material.dispose();
    } else {
      mesh.material?.dispose();
    }
  }
  group.clear();
}

function getTexture(
  runtime: ViewportRuntime,
  url: string | undefined,
  colorSpace: THREE.ColorSpace,
  transform?: {
    location: [number, number, number];
    rotation: [number, number, number];
    scale: [number, number, number];
  },
): THREE.Texture | null {
  if (!url) return null;
  const cacheKey = `${url}:${JSON.stringify(transform ?? null)}:${colorSpace}`;
  const cached = runtime.textureCache.get(cacheKey);
  if (cached) return cached;

  const texture = new THREE.TextureLoader().load(url);
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.offset.set(transform?.location[0] ?? 0, transform?.location[1] ?? 0);
  texture.rotation = transform?.rotation[2] ?? 0;
  texture.repeat.set(transform?.scale[0] ?? 1, transform?.scale[1] ?? 1);
  texture.needsUpdate = true;
  texture.userData.companionUrl = url;
  runtime.textureCache.set(cacheKey, texture);
  return texture;
}

function syncMaterial(
  runtime: ViewportRuntime,
  material: THREE.MeshPhysicalMaterial,
  object: CompanionObjectSummary,
  displayMode: CompanionViewportProps['displayMode'],
): void {
  const useMaterial = displayMode === 'material';
  const isWireframe = displayMode === 'wireframe';
  const isXray = displayMode === 'xray';
  const surface = object.material;
  const textureColorSpace = THREE.SRGBColorSpace;
  const flatShading = object.shading !== 'smooth';
  if (material.flatShading !== flatShading) {
    material.flatShading = flatShading;
    material.needsUpdate = true;
  }
  const previousMaps = [
    material.map,
    material.normalMap,
    material.bumpMap,
    material.roughnessMap,
    material.metalnessMap,
    material.aoMap,
    material.displacementMap,
    material.emissiveMap,
  ];

  material.color.set(
    useMaterial && surface.baseColorTextureUrl ? '#ffffff' :
      useMaterial ? surface.color : '#8c929d',
  );
  material.roughness = useMaterial ? surface.roughness : 0.58;
  material.metalness = useMaterial ? surface.metalness : 0.06;
  material.ior = surface.ior;
  material.specularIntensity = surface.specular;
  material.emissive.set(
    useMaterial ? surface.emissiveColor : '#000000',
  );
  material.emissiveIntensity =
    useMaterial ? surface.emissiveIntensity : 0;
  material.opacity = isXray
    ? Math.min(surface.opacity, 0.38)
    : useMaterial
      ? surface.opacity
      : 1;
  material.transparent = isXray || (useMaterial && surface.opacity < 1);
  material.depthWrite = !material.transparent;
  material.wireframe = isWireframe;

  material.map = useMaterial
    ? getTexture(runtime, surface.baseColorTextureUrl, textureColorSpace, surface.textureTransform)
    : null;
  material.normalMap = useMaterial
    ? getTexture(runtime, surface.normalTextureUrl, THREE.NoColorSpace, surface.normalTextureTransform)
    : null;
  material.normalScale.set(
    surface.normalMapStrength ?? 1,
    surface.normalMapStrength ?? 1,
  );
  material.bumpMap = useMaterial
    ? getTexture(runtime, surface.bumpTextureUrl, THREE.NoColorSpace, surface.bumpTextureTransform)
    : null;
  material.bumpScale = surface.bumpScale ?? 1;
  material.roughnessMap = useMaterial
    ? getTexture(runtime, surface.roughnessTextureUrl, THREE.NoColorSpace)
    : null;
  material.metalnessMap = useMaterial
    ? getTexture(runtime, surface.metallicTextureUrl, THREE.NoColorSpace)
    : null;
  material.aoMap = useMaterial
    ? getTexture(runtime, surface.aoTextureUrl, THREE.NoColorSpace)
    : null;
  material.aoMapIntensity = surface.aoStrength ?? 1;
  material.displacementMap = useMaterial
    ? getTexture(runtime, surface.displacementTextureUrl, THREE.NoColorSpace)
    : null;
  material.displacementScale = surface.displacementScale ?? 0;
  material.emissiveMap = useMaterial
    ? getTexture(runtime, surface.emissionTextureUrl, textureColorSpace, surface.textureTransform)
    : null;

  if (
    previousMaps.some(
      (previous, index) =>
        previous !==
        [
          material.map,
          material.normalMap,
          material.bumpMap,
          material.roughnessMap,
          material.metalnessMap,
          material.aoMap,
          material.displacementMap,
          material.emissiveMap,
        ][index],
    )
  ) {
    material.needsUpdate = true;
  }
}

export function CompanionViewport({
  objects,
  selectedObjectId,
  backgroundColor,
  backgroundMode,
  displayMode,
  showGrid,
  materialProfile,
  environmentRotation,
  environmentIntensity,
  className,
}: CompanionViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<ViewportRuntime | null>(null);
  const signature = useMemo(() => getModelSignature(objects), [objects]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = false;
    container.replaceChildren(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background =
      backgroundMode === 'transparent' ? null : new THREE.Color(backgroundColor);
    scene.fog =
      backgroundMode === 'transparent'
        ? null
        : new THREE.FogExp2(new THREE.Color(backgroundColor), 0.011);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.05, 1000);
    camera.up.set(0, 0, 1);
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0,
      0.4,
      0.85,
    );
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
    composer.setSize(width, height);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.5;
    controls.maxDistance = 500;
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    controls.addEventListener('start', () => {
      if (runtimeRef.current) runtimeRef.current.cameraInteracted = true;
    });
    camera.position.set(7, -9, 6);
    controls.target.set(0, 0, 0);
    controls.update();

    const hemiLight = new THREE.HemisphereLight(0xa6bddb, 0x262930, 0.8);
    scene.add(hemiLight);
    const grid = new THREE.GridHelper(32, 32, 0x3f444f, 0x2a2d35);
    grid.rotation.x = Math.PI / 2;
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const material of gridMaterials) {
      material.transparent = true;
      material.opacity = 0.85;
      material.depthWrite = false;
    }
    scene.add(grid);
    const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.45);
    keyLight.position.set(7, -8, 12);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xc2d4ff, 0.55);
    rimLight.position.set(-8, 7, 6);
    scene.add(rimLight);
    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.28);
    fillLight.position.set(-6, -7, 4);
    scene.add(fillLight);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    let frameId = 0;
    const render = () => {
      frameId = window.requestAnimationFrame(render);
      controls.update();
      if (runtimeRef.current?.materialProfile && bloomPass.strength > 0) {
        composer.render();
      }
      else renderer.render(scene, camera);
    };
    render();

    const resizeObserver = new ResizeObserver(() => {
      const nextWidth = Math.max(1, container.clientWidth);
      const nextHeight = Math.max(1, container.clientHeight);
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(nextWidth, nextHeight);
      composer.setSize(nextWidth, nextHeight);
    });
    resizeObserver.observe(container);

    runtimeRef.current = {
      camera,
      controls,
      renderer,
      composer,
      bloomPass,
      scene,
      grid,
      hemiLight,
      keyLight,
      rimLight,
      fillLight,
      modelGroup,
      resizeObserver,
      modelSignature: '',
      meshes: new Map(),
      textureCache: new Map(),
      cameraInitialized: false,
      cameraInteracted: false,
      materialProfile: false,
    };

    return () => {
      window.cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      disposeModelGroup(modelGroup);
      runtimeRef.current?.textureCache.forEach((texture) => texture.dispose());
      runtimeRef.current?.textureCache.clear();
      grid.geometry.dispose();
      if (Array.isArray(grid.material)) {
        for (const material of grid.material) material.dispose();
      } else {
        grid.material.dispose();
      }
      renderer.dispose();
      composer.dispose();
      runtimeRef.current = null;
      container.replaceChildren();
    };
  }, []);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;

    runtime.materialProfile = materialProfile;
    const background = new THREE.Color(backgroundColor);
    runtime.scene.background =
      backgroundMode === 'transparent' ? null : background;
    runtime.scene.fog =
      backgroundMode === 'transparent' || backgroundColor.toLowerCase() === '#000000'
        ? null
        : new THREE.FogExp2(background, materialProfile ? 0.0085 : 0.011);
    runtime.renderer.setClearColor(
      backgroundMode === 'transparent' ? 0x000000 : background,
      backgroundMode === 'transparent' ? 0 : 1,
    );
    runtime.grid.visible = showGrid && backgroundColor.toLowerCase() !== '#000000';
    runtime.scene.environmentRotation.set(
      0,
      0,
      THREE.MathUtils.degToRad(environmentRotation),
    );
    runtime.scene.environmentIntensity = environmentIntensity;
    if (materialProfile) {
      runtime.hemiLight.color.setHex(0xdbeafe);
      runtime.hemiLight.groundColor.setHex(0x1e222b);
      runtime.hemiLight.intensity = 0.92;
      runtime.keyLight.color.setHex(0xfff6ea);
      runtime.keyLight.intensity = 1.85;
      runtime.rimLight.color.setHex(0xc7dcff);
      runtime.rimLight.intensity = 0.9;
      runtime.fillLight.color.setHex(0xe2e8f0);
      runtime.fillLight.intensity = 0.52;
      runtime.scene.environmentIntensity = environmentIntensity;
      runtime.renderer.toneMappingExposure = 1.12;
    } else {
      runtime.hemiLight.color.setHex(0xa6bddb);
      runtime.hemiLight.groundColor.setHex(0x262930);
      runtime.hemiLight.intensity = 0.8;
      runtime.keyLight.color.setHex(0xfff5e8);
      runtime.keyLight.intensity = 1.45;
      runtime.rimLight.color.setHex(0xc2d4ff);
      runtime.rimLight.intensity = 0.55;
      runtime.fillLight.color.setHex(0xdbeafe);
      runtime.fillLight.intensity = 0.28;
      runtime.scene.environmentIntensity = environmentIntensity;
      runtime.renderer.toneMappingExposure = 1.02;
    }

    if (runtime.modelSignature !== signature) {
      disposeModelGroup(runtime.modelGroup);
      runtime.meshes.clear();
      const bounds = new THREE.Box3();
      let hasGeometry = false;

      for (const object of objects) {
        if (!object.visible || !object.previewPositions?.length) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(object.previewPositions, 3),
        );
        if (object.previewIndices?.length) {
          geometry.setIndex(object.previewIndices);
        }
        if (object.previewNormals?.length === object.previewPositions.length) {
          geometry.setAttribute(
            'normal',
            new THREE.Float32BufferAttribute(object.previewNormals, 3),
          );
        } else {
          geometry.computeVertexNormals();
        }
        if (object.previewUvs?.length) {
          const uvAttribute = new THREE.Float32BufferAttribute(
            object.previewUvs,
            2,
          );
          geometry.setAttribute('uv', uvAttribute);
          geometry.setAttribute('uv2', uvAttribute.clone());
        }
        const material = new THREE.MeshPhysicalMaterial({
          color: object.material.color,
          roughness: object.material.roughness,
          metalness: object.material.metalness,
          side: THREE.DoubleSide,
          flatShading: object.shading !== 'smooth',
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.fromArray(object.transform.position);
        mesh.rotation.set(...object.transform.rotation);
        mesh.scale.fromArray(object.transform.scale);
        mesh.userData.objectId = object.id;
        runtime.modelGroup.add(mesh);
        runtime.meshes.set(object.id, mesh);
        bounds.expandByObject(mesh);
        hasGeometry = true;
      }

      if (hasGeometry && !runtime.cameraInitialized && !runtime.cameraInteracted) {
        const center = bounds.getCenter(new THREE.Vector3());
        const size = bounds.getSize(new THREE.Vector3());
        const distance = Math.max(2.5, size.length() * 1.8);
        runtime.controls.target.copy(center);
        runtime.camera.position.set(
          center.x + distance,
          center.y - distance,
          center.z + distance * 0.75,
        );
        runtime.cameraInitialized = true;
        runtime.camera.lookAt(center);
        runtime.controls.update();
      }
      runtime.modelSignature = signature;
    }

    for (const object of objects) {
      const mesh = runtime.meshes.get(object.id);
      if (!mesh) continue;
      mesh.position.fromArray(object.transform.position);
      mesh.rotation.set(...object.transform.rotation);
      mesh.scale.fromArray(object.transform.scale);
      mesh.userData.selected = object.id === selectedObjectId;
      const material = mesh.material as THREE.MeshPhysicalMaterial;
      syncMaterial(runtime, material, object, displayMode);
    }
    const bloomObject = objects.reduce(
      (strongest, object) =>
        (object.material.bloomStrength ?? 0) > strongest.strength
          ? {
              strength: object.material.bloomStrength ?? 0,
              radius: object.material.bloomRadius ?? 0.4,
              threshold: object.material.bloomThreshold ?? 0.85,
            }
          : strongest,
      { strength: 0, radius: 0.4, threshold: 0.85 },
    );
    runtime.bloomPass.strength = bloomObject.strength;
    runtime.bloomPass.radius = bloomObject.radius;
    runtime.bloomPass.threshold = bloomObject.threshold;
  }, [
    backgroundColor,
    backgroundMode,
    displayMode,
    environmentIntensity,
    environmentRotation,
    materialProfile,
    objects,
    selectedObjectId,
    showGrid,
    signature,
  ]);

  return (
    <div
      ref={containerRef}
      className={`min-h-0 w-full overflow-hidden rounded-xl border border-[#2b2e36] ${
        backgroundMode === 'transparent' ? 'bg-transparent' : 'bg-[#111317]'
      } touch-none ${className ?? ''}`}
      aria-label="Visor 3D remoto"
    />
  );
}
