import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const WIDTH_PX = 3;

/**
 * Coloured line of constant width around a model, also visible through walls. The silhouette is written to the stencil
 * buffer first; a copy grown along welded normals is then painted wherever the silhouette is not.
 */
export class SelectionOutline {
  private readonly silhouette = new THREE.MeshBasicMaterial({
    colorWrite: false, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp,
  });
  private readonly line = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
    uniforms: { color: { value: new THREE.Color() }, viewport: { value: new THREE.Vector2(1, 1) }, width: { value: WIDTH_PX } },
    vertexShader: `uniform vec2 viewport; uniform float width;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vec2 outward = (normalMatrix * normal).xy;
        gl_Position.xy += outward / max(length(outward), 0.0001) * width * 2.0 / viewport * gl_Position.w;
      }`,
    fragmentShader: `uniform vec3 color;
      void main() {
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  private readonly shells = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();

  setColor(color: number) { this.line.uniforms.color.value.set(color); }
  setViewport(width: number, height: number) { this.line.uniforms.viewport.value.set(width, height); }

  /** Adds the outline to `model` and returns its parts, to be shown or hidden with the selection. */
  attach(model: THREE.Object3D): THREE.Object3D[] {
    const meshes: THREE.Mesh[] = [];
    model.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
    return meshes.flatMap((mesh) => {
      const shell = this.shell(mesh.geometry);
      return [this.silhouette, this.line].map((material, index) => {
        const part = new THREE.Mesh(shell, material);
        part.renderOrder = 30 + index;
        part.raycast = () => {};
        mesh.add(part);
        return part;
      });
    });
  }

  private shell(source: THREE.BufferGeometry): THREE.BufferGeometry {
    let shell = this.shells.get(source);
    if (!shell) {
      const bare = new THREE.BufferGeometry();
      bare.setAttribute("position", source.getAttribute("position"));
      bare.setIndex(source.index);
      shell = mergeVertices(bare, 1e-4);
      shell.computeVertexNormals();
      this.shells.set(source, shell);
    }
    return shell;
  }

  dispose() {
    this.shells.forEach((shell) => shell.dispose());
    this.silhouette.dispose();
    this.line.dispose();
  }
}
