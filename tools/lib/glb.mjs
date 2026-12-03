// Minimal, dependency-free glTF 2.0 binary (GLB) writer used by the asset generators.
// Supports: triangle meshes (POSITION / NORMAL / indices), PBR metallic-roughness materials,
// node hierarchy with TRS and extras. Units are metres; glTF convention +Y up, -Z forward.

const FLOAT = 5126;
const UINT32 = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

export class GltfBuilder {
  constructor({ generator = 'spatial-habitat-explorer/tools', copyright } = {}) {
    this.json = {
      asset: { version: '2.0', generator, ...(copyright ? { copyright } : {}) },
      scene: 0,
      scenes: [{ nodes: [] }],
      nodes: [],
      meshes: [],
      materials: [],
      accessors: [],
      bufferViews: [],
      buffers: [{ byteLength: 0 }],
    };
    this.chunks = [];
    this.byteLength = 0;
    this.materialIndex = new Map();
  }

  /** @returns {number} material index */
  material(name, { color = [0.8, 0.8, 0.8, 1], metallic = 0, roughness = 0.8, emissive, doubleSided = false } = {}) {
    if (this.materialIndex.has(name)) return this.materialIndex.get(name);
    const mat = {
      name,
      pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: metallic, roughnessFactor: roughness },
      doubleSided,
    };
    if (color[3] < 1) mat.alphaMode = 'BLEND';
    if (emissive) mat.emissiveFactor = emissive;
    this.json.materials.push(mat);
    const idx = this.json.materials.length - 1;
    this.materialIndex.set(name, idx);
    return idx;
  }

  #pushView(typed, target) {
    const pad = (4 - (this.byteLength % 4)) % 4;
    if (pad) {
      this.chunks.push(Buffer.alloc(pad));
      this.byteLength += pad;
    }
    const buf = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
    this.chunks.push(buf);
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.byteLength, byteLength: buf.byteLength, target });
    this.byteLength += buf.byteLength;
    return this.json.bufferViews.length - 1;
  }

  #accessor(typed, type, componentType, target, withBounds) {
    const view = this.#pushView(typed, target);
    const size = type === 'VEC3' ? 3 : 1;
    const acc = { bufferView: view, componentType, count: typed.length / size, type };
    if (withBounds) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < typed.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], typed[i + k]);
          max[k] = Math.max(max[k], typed[i + k]);
        }
      }
      acc.min = min;
      acc.max = max;
    }
    this.json.accessors.push(acc);
    return this.json.accessors.length - 1;
  }

  /** primitives: [{ geometry: {positions, normals, indices}, material }] */
  mesh(name, primitives) {
    const prims = primitives
      .filter((p) => p.geometry.indices.length > 0)
      .map(({ geometry, material }) => ({
        attributes: {
          POSITION: this.#accessor(new Float32Array(geometry.positions), 'VEC3', FLOAT, ARRAY_BUFFER, true),
          NORMAL: this.#accessor(new Float32Array(geometry.normals), 'VEC3', FLOAT, ARRAY_BUFFER, false),
        },
        indices: this.#accessor(new Uint32Array(geometry.indices), 'SCALAR', UINT32, ELEMENT_ARRAY_BUFFER, false),
        material,
        mode: 4,
      }));
    this.json.meshes.push({ name, primitives: prims });
    return this.json.meshes.length - 1;
  }

  node(def, { root = false } = {}) {
    this.json.nodes.push(def);
    const idx = this.json.nodes.length - 1;
    if (root) this.json.scenes[0].nodes.push(idx);
    return idx;
  }

  toGLB() {
    const bin = Buffer.concat(this.chunks);
    const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
    this.json.buffers[0].byteLength = bin.length;
    for (const key of ['materials', 'meshes', 'accessors', 'bufferViews']) {
      if (this.json[key].length === 0) delete this.json[key];
    }
    let jsonBuf = Buffer.from(JSON.stringify(this.json), 'utf8');
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binPadded.length, 8);
    const jsonHead = Buffer.alloc(8);
    jsonHead.writeUInt32LE(jsonBuf.length, 0);
    jsonHead.writeUInt32LE(0x4e4f534a, 4);
    const binHead = Buffer.alloc(8);
    binHead.writeUInt32LE(binPadded.length, 0);
    binHead.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([header, jsonHead, jsonBuf, binHead, binPadded]);
  }
}

/** Mutable geometry accumulator so many boxes can be merged into one primitive (fewer draw calls). */
export class GeometryBatch {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.indices = [];
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  /** Axis-aligned box from min corner to max corner (glTF space). Optional rotation about Y (radians) around its centre. */
  box(min, max, rotY = 0) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const c = Math.cos(rotY);
    const s = Math.sin(rotY);
    const rot = (x, z) => [cx + (x - cx) * c + (z - cz) * s, cz - (x - cx) * s + (z - cz) * c];
    const faces = [
      { n: [1, 0, 0], v: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
      { n: [-1, 0, 0], v: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] },
      { n: [0, 1, 0], v: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]] },
      { n: [0, -1, 0], v: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]] },
      { n: [0, 0, 1], v: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
      { n: [0, 0, -1], v: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
    ];
    for (const f of faces) {
      const base = this.vertexCount;
      const [nx, nz] = [f.n[0] * c + f.n[2] * s, -f.n[0] * s + f.n[2] * c];
      for (const [x, y, z] of f.v) {
        const [rx, rz] = rot(x, z);
        this.positions.push(rx, y, rz);
        this.normals.push(nx, f.n[1], nz);
      }
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return this;
  }

  /** Vertical cylinder (approximated with `segments` sides), centre at (cx, y0, cz). */
  cylinder(cx, cz, radius, y0, y1, segments = 12) {
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      const base = this.vertexCount;
      const p = (a, y) => [cx + Math.cos(a) * radius, y, cz + Math.sin(a) * radius];
      for (const v of [p(a0, y0), p(a1, y0), p(a1, y1), p(a0, y1)]) {
        this.positions.push(...v);
        this.normals.push(Math.cos(am), 0, Math.sin(am));
      }
      this.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      // caps
      const t = this.vertexCount;
      this.positions.push(cx, y1, cz, ...p(a1, y1), ...p(a0, y1));
      this.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      this.indices.push(t, t + 1, t + 2);
    }
    return this;
  }
}
