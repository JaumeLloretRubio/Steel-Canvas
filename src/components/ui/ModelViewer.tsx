import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

interface ModelViewerProps {
    filePath: string;
    fileType: string;
    theme: string;
}

/** Decode base64 string to ArrayBuffer */
const base64ToArrayBuffer = (b64: string): ArrayBuffer => {
    const bin = atob(b64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return buf.buffer;
};

export const ModelViewer = ({ filePath, fileType, theme }: ModelViewerProps) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const animFrameRef = useRef<number>(0);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        let disposed = false;

        const width = container.clientWidth;
        const height = container.clientHeight;

        // Scene setup
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(theme === 'dark' ? 0x0f0f0f : 0xf5f5f5);

        const camera = new THREE.PerspectiveCamera(50, width / height, 0.01, 10000);
        camera.position.set(0, 1, 3);

        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setSize(width, height);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.2;
        container.appendChild(renderer.domElement);
        rendererRef.current = renderer;

        // Controls
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;

        // Lighting
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
        scene.add(ambientLight);

        const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
        dirLight.position.set(5, 10, 7);
        scene.add(dirLight);

        const fillLight = new THREE.DirectionalLight(0xffffff, 0.4);
        fillLight.position.set(-3, -2, -5);
        scene.add(fillLight);

        // Grid helper
        const grid = new THREE.GridHelper(10, 20, 0x444444, 0x222222);
        scene.add(grid);

        // Fit camera to object
        const fitCamera = (object: THREE.Object3D) => {
            const box = new THREE.Box3().setFromObject(object);
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());

            const maxDim = Math.max(size.x, size.y, size.z);
            const fov = camera.fov * (Math.PI / 180);
            let cameraDistance = (maxDim / 2) / Math.tan(fov / 2);
            cameraDistance *= 1.6;

            camera.position.set(center.x + cameraDistance * 0.5, center.y + cameraDistance * 0.4, center.z + cameraDistance);
            camera.near = cameraDistance / 100;
            camera.far = cameraDistance * 100;
            camera.updateProjectionMatrix();

            controls.target.copy(center);
            controls.update();
        };

        // Apply default material to meshes without proper materials
        const applyDefaultMaterial = (object: THREE.Object3D) => {
            object.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                    if (!child.material || (child.material instanceof THREE.MeshBasicMaterial && child.material.color.getHex() === 0xffffff)) {
                        child.material = new THREE.MeshStandardMaterial({
                            color: 0x8899aa,
                            metalness: 0.3,
                            roughness: 0.6,
                        });
                    }
                }
            });
        };

        const addObject = (object: THREE.Object3D) => {
            if (disposed) return;
            applyDefaultMaterial(object);
            scene.add(object);
            fitCamera(object);
            setLoading(false);
        };

        // Load file via Tauri IPC (works in both dev and production builds)
        // Three.js .load() uses fetch() which fails with Tauri's asset protocol in prod
        const ext = fileType.toLowerCase().replace(/^\./, '');
        const isTextFormat = ext === 'obj' || ext === 'gltf';

        const loadModel = async () => {
            try {
                if (isTextFormat) {
                    // OBJ and GLTF are text-based formats
                    const text: string = await invoke('load_file', { path: filePath });
                    if (disposed) return;

                    if (ext === 'obj') {
                        const object = new OBJLoader().parse(text);
                        addObject(object);
                    } else {
                        // GLTF JSON — parse as JSON ArrayBuffer
                        const encoder = new TextEncoder();
                        const buf = encoder.encode(text).buffer;
                        new GLTFLoader().parse(buf, '', (gltf) => addObject(gltf.scene), (err) => {
                            throw err;
                        });
                    }
                } else {
                    // Binary formats: STL, FBX, GLB
                    const b64: string = await invoke('load_file_binary', { path: filePath });
                    if (disposed) return;
                    const buffer = base64ToArrayBuffer(b64);

                    if (ext === 'stl') {
                        const geometry = new STLLoader().parse(buffer);
                        const material = new THREE.MeshStandardMaterial({
                            color: 0x8899aa,
                            metalness: 0.3,
                            roughness: 0.6,
                        });
                        const mesh = new THREE.Mesh(geometry, material);
                        addObject(mesh);
                    } else if (ext === 'fbx') {
                        const object = new FBXLoader().parse(buffer, '');
                        addObject(object);
                    } else if (ext === 'glb') {
                        new GLTFLoader().parse(buffer, '', (gltf) => addObject(gltf.scene), (err) => {
                            throw err;
                        });
                    } else {
                        setError(`Unsupported 3D format: .${ext}`);
                        setLoading(false);
                    }
                }
            } catch (err) {
                if (disposed) return;
                console.error('3D model load error:', err);
                setError(`Failed to load model: ${err instanceof Error ? err.message : String(err)}`);
                setLoading(false);
            }
        };

        loadModel();

        // Animation loop
        const animate = () => {
            animFrameRef.current = requestAnimationFrame(animate);
            controls.update();
            renderer.render(scene, camera);
        };
        animate();

        // Resize observer
        const resizeObserver = new ResizeObserver(() => {
            const w = container.clientWidth;
            const h = container.clientHeight;
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
        });
        resizeObserver.observe(container);

        return () => {
            disposed = true;
            resizeObserver.disconnect();
            cancelAnimationFrame(animFrameRef.current);
            controls.dispose();
            renderer.dispose();
            scene.traverse((obj) => {
                if (obj instanceof THREE.Mesh) {
                    obj.geometry?.dispose();
                    if (Array.isArray(obj.material)) {
                        obj.material.forEach(m => m.dispose());
                    } else {
                        obj.material?.dispose();
                    }
                }
            });
            if (container.contains(renderer.domElement)) {
                container.removeChild(renderer.domElement);
            }
            rendererRef.current = null;
        };
    }, [filePath, fileType, theme]);

    if (error) {
        return (
            <div className={`w-full h-full flex items-center justify-center ${theme === 'dark' ? 'text-red-400' : 'text-red-500'}`}>
                <span className="text-sm">{error}</span>
            </div>
        );
    }

    return (
        <div ref={containerRef} className="w-full h-full relative">
            {loading && (
                <div className={`absolute inset-0 flex items-center justify-center z-10 ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                    <span className="text-sm font-medium">Loading 3D model...</span>
                </div>
            )}
        </div>
    );
};
