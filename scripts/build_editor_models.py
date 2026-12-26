"""Packs the training app's equipment models into small GLB files for the web scenario editor.

    python scripts/build_editor_models.py <Unity>/Assets/_Fire3D/Art/Equipment public/models/equipment

Each output holds one capability at real size in the editor's prefab axes (front -Z): a wall item has its back at z = 0
and its middle at y = 0, a standing item stands on y = 0, a ceiling item hangs from y = 0. Only positions, normals, UVs
and a reduced base colour image are kept. Authors and licences: src/app/credits/page.tsx.
"""
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

TEXTURE = 512
COMPONENT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}

# capability: source, mount, size axis (h height, w widest side), metres, turn in degrees, options
MODELS = {
    "extinguisher.portable": ("Extinguisher/korean_fire_extinguisher_01_1k.gltf", "stand", None, 0, 180, {"drop_stand": True}),
    "extinguisher.hose_reel": ("Tripo/FireCabinetVN/FireCabinetVN.gltf", "wall", "w", 0.9, 180, {"max_depth": 0.24}),
    "power.breaker": ("Blendkit/ElectricalPanel/ElectricalPanel.gltf", "wall", "h", 0.7, 180, {}),
    "tool.emergency_hammer": ("Hammer/EmergencyHammer.glb", "wall", "h", 0.28, 180, {}),
    "alarm.call_point": ("Sketchfab/CallPointButton/CallPointButton.gltf", "wall", "h", 0.12, 180, {}),
    "alarm.detector": ("Sketchfab/SmokeDetector/SmokeDetector.gltf", "ceiling", "w", 0.12, 0, {}),
    "suppression.sprinkler": ("Sketchfab/SprinklerPack/SprinklerPack.gltf", "ceiling", "h", 0.09, 0, {"material": "sprinkler", "upside_down": True}),
    "gas.valve": ("Blendkit/LpgTank/LpgTank.gltf", "stand", "h", 0.58, 180, {}),
    "firstaid.kit": ("MedicalBox/medical_box_1k.gltf", "stand", "w", 0.32, 180, {}),
    "ppe.escape_hood": ("Tripo/EscapeHood/EscapeHood.gltf", "stand", None, 0, 180, {}),
    "bait.belongings": ("Laptop/classic_laptop_1k.gltf", "stand", "w", 0.4, 180, {}),
    "furniture.bed": ("Blanket/Bed.glb", "stand", None, 0, 0, {}),
    "item.blanket": ("Blanket/BlanketFolded.glb", "stand", None, 0, 0, {}),
    "item.towel": ("Towel/TowelFolded.glb", "stand", None, 0, 0, {}),
    "item.clothing": ("Clothing/ShirtDropped/ShirtDropped.gltf", "stand", None, 0, 0, {}),
    "water.sink": ("Bathroom/bathroomSink.glb", "stand", "h", 0.9, 180, {}),
    "water.bath": ("Bathroom/bathtub.glb", "stand", "w", 1.6, 0, {}),
    "water.shower": ("Bathroom/shower.glb", "stand", "h", 2.1, 0, {}),
}


class Source:
    def __init__(self, path: Path):
        self.folder = path.parent
        raw = path.read_bytes()
        self.blob = b""
        if path.suffix == ".glb":
            length = struct.unpack("<I", raw[12:16])[0]
            self.gltf = json.loads(raw[20:20 + length])
            self.blob = raw[28 + length:]
        else:
            self.gltf = json.loads(raw)
        self.buffers = [self.blob if "uri" not in b else (self.folder / b["uri"]).read_bytes() for b in self.gltf["buffers"]]

    def view(self, index):
        v = self.gltf["bufferViews"][index]
        start = v.get("byteOffset", 0)
        return self.buffers[v["buffer"]][start:start + v["byteLength"]], v.get("byteStride")

    def accessor(self, index):
        a = self.gltf["accessors"][index]
        data, stride = self.view(a["bufferView"])
        dtype, width = np.dtype(COMPONENT[a["componentType"]]), WIDTH[a["type"]]
        stride = stride or dtype.itemsize * width
        rows = np.ndarray((a["count"], width), dtype, data, a.get("byteOffset", 0), (stride, dtype.itemsize)).copy()
        if a.get("normalized"):
            rows = rows.astype(np.float32) / np.iinfo(dtype).max
        return rows

    def image(self, texture):
        i = self.gltf["images"][self.gltf["textures"][texture]["source"]]
        return Image.open(io.BytesIO(self.view(i["bufferView"])[0]) if "bufferView" in i else self.folder / i["uri"])


def node_matrix(node):
    if "matrix" in node:
        return np.array(node["matrix"], float).reshape(4, 4).T
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    turn = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    m = np.eye(4)
    m[:3, :3] = turn * np.array(node.get("scale", (1, 1, 1)))
    m[:3, 3] = node.get("translation", (0, 0, 0))
    return m


def parts(source):
    """Every primitive in world space: (material index, positions, normals, uvs, triangles)."""
    nodes = source.gltf["nodes"]
    children = {c for n in nodes for c in n.get("children", [])}
    stack = [(i, np.eye(4)) for i in range(len(nodes)) if i not in children]
    while stack:
        index, parent = stack.pop()
        node = nodes[index]
        world = parent @ node_matrix(node)
        stack += [(c, world) for c in node.get("children", [])]
        if "mesh" not in node:
            continue
        for p in source.gltf["meshes"][node["mesh"]]["primitives"]:
            position = source.accessor(p["attributes"]["POSITION"]).astype(float) @ world[:3, :3].T + world[:3, 3]
            normal = source.accessor(p["attributes"]["NORMAL"]).astype(float) @ np.linalg.inv(world[:3, :3])
            normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-9)
            uv = source.accessor(p["attributes"]["TEXCOORD_0"]).astype(float) if "TEXCOORD_0" in p["attributes"] else np.zeros((len(position), 2))
            faces = (source.accessor(p["indices"]) if "indices" in p else np.arange(len(position))).reshape(-1, 3).astype(np.int64)
            if np.linalg.det(world[:3, :3]) < 0:
                faces = faces[:, ::-1]
            yield p.get("material"), position, normal, uv, faces


def without_floor_stand(position, faces):
    """Drops the connected pieces of the wire stand the bottle sits in: they start at the floor and stay below 30 cm."""
    _, weld = np.unique(np.round(position, 5), axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    parent = np.arange(weld.max() + 1)
    while True:  # label propagation
        low = np.minimum.reduce([parent[weld[faces[:, k]]] for k in range(3)])
        before = parent.copy()
        for k in range(3):
            np.minimum.at(parent, weld[faces[:, k]], low)
        if (parent == before).all():
            break
    label = parent[weld[faces[:, 0]]]
    keep = np.ones(len(faces), bool)
    for piece in np.unique(label):
        mask = label == piece
        p = position[faces[mask]].reshape(-1, 3)
        low, high = p.min(0), p.max(0)
        if low[1] < 0.02 and high[1] < 0.3:
            keep[mask] = False
    return faces[keep]


def build(source_path, mount, axis, metres, turn, options):
    source = Source(source_path)
    materials = source.gltf.get("materials", [])
    pieces = []
    for material, position, normal, uv, faces in parts(source):
        name = materials[material].get("name", "") if material is not None else ""
        if options.get("material") and options["material"] not in name.lower():
            continue
        if options.get("drop_stand"):
            faces = without_floor_stand(position, faces)
        used, faces = np.unique(faces, return_inverse=True)
        if len(used):
            pieces.append([material, position[used], normal[used], uv[used], faces.reshape(-1, 3)])
    a = np.radians(turn)
    spin = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
    if options.get("upside_down"):
        spin = spin @ np.diag([1, -1, -1])
    for p in pieces:
        p[1], p[2] = p[1] @ spin.T, p[2] @ spin.T
    every = np.concatenate([p[1] for p in pieces])
    low, high = every.min(0), every.max(0)
    size = high - low
    scale = np.ones(3) * (metres / (size[1] if axis == "h" else max(size[0], size[2])) if axis else 1)
    if options.get("max_depth"):
        scale[2] = min(scale[2], options["max_depth"] / size[2])
    middle = (low + high) / 2
    origin = {"wall": (middle[0], middle[1], high[2]), "stand": (middle[0], low[1], middle[2]), "ceiling": (middle[0], high[1], middle[2])}[mount]
    for p in pieces:
        p[1] = (p[1] - origin) * scale
        p[2] = p[2] / scale
        p[2] /= np.maximum(np.linalg.norm(p[2], axis=1, keepdims=True), 1e-9)
    return write(source, materials, pieces), size * scale


def write(source, materials, pieces):
    out = {"asset": {"version": "2.0", "generator": "FET3D editor models"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
           "meshes": [{"primitives": []}], "materials": [], "accessors": [], "bufferViews": [], "buffers": []}
    blob, seen, images = bytearray(), {}, {}

    def view(data, target=None):
        blob.extend(b"\0" * (-len(blob) % 4))
        out["bufferViews"].append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(data), **({"target": target} if target else {})})
        blob.extend(data)
        return len(out["bufferViews"]) - 1

    def accessor(rows, kind, component, target, bounds=False):
        out["accessors"].append({"bufferView": view(rows.tobytes(), target), "componentType": component, "count": len(rows), "type": kind,
                                 **({"min": rows.min(0).tolist(), "max": rows.max(0).tolist()} if bounds else {})})
        return len(out["accessors"]) - 1

    for material, position, normal, uv, faces in pieces:
        if material not in seen:
            m = materials[material] if material is not None else {}
            pbr = m.get("pbrMetallicRoughness", {})
            textured = "baseColorTexture" in pbr
            colour = pbr.get("baseColorFactor", [1, 1, 1, 1])
            if not textured:  # plain white burns out under the editor's lights
                colour = [min(c, 0.72) for c in colour[:3]] + colour[3:]
            entry = {"baseColorFactor": colour,
                     "metallicFactor": 0.1 if "metallicRoughnessTexture" in pbr else min(pbr.get("metallicFactor", 1), 0.5),
                     "roughnessFactor": 0.45 if "metallicRoughnessTexture" in pbr else pbr.get("roughnessFactor", 1)}
            if textured:
                index = pbr["baseColorTexture"]["index"]
                if index not in images:
                    picture = source.image(index).convert("RGB")
                    picture.thumbnail((TEXTURE, TEXTURE), Image.LANCZOS)
                    data = io.BytesIO()
                    picture.save(data, "JPEG", quality=82)
                    out.setdefault("images", []).append({"bufferView": view(data.getvalue()), "mimeType": "image/jpeg"})
                    out.setdefault("textures", []).append({"source": len(out["images"]) - 1})
                    images[index] = len(out["textures"]) - 1
                entry["baseColorTexture"] = {"index": images[index]}
            out["materials"].append({"pbrMetallicRoughness": entry, "doubleSided": bool(m.get("doubleSided")),
                                     **({"alphaMode": "BLEND"} if m.get("alphaMode") == "BLEND" else {})})
            seen[material] = len(out["materials"]) - 1
        wide = len(position) > 65535
        primitive = {"attributes": {"POSITION": accessor(position.astype(np.float32), "VEC3", 5126, 34962, True), "NORMAL": accessor(normal.astype(np.float32), "VEC3", 5126, 34962)},
                     "indices": accessor(faces.reshape(-1, 1).astype(np.uint32 if wide else np.uint16), "SCALAR", 5125 if wide else 5123, 34963), "material": seen[material]}
        if "baseColorTexture" in out["materials"][seen[material]]["pbrMetallicRoughness"]:
            primitive["attributes"]["TEXCOORD_0"] = accessor(uv.astype(np.float32), "VEC2", 5126, 34962)
        out["meshes"][0]["primitives"].append(primitive)
    blob.extend(b"\0" * (-len(blob) % 4))
    out["buffers"] = [{"byteLength": len(blob)}]
    text = json.dumps(out, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return struct.pack("<4sII", b"glTF", 2, 28 + len(text) + len(blob)) + struct.pack("<I4s", len(text), b"JSON") + text + struct.pack("<I4s", len(blob), b"BIN\0") + bytes(blob)


def main():
    art, target = Path(sys.argv[1]), Path(sys.argv[2])
    target.mkdir(parents=True, exist_ok=True)
    for capability, (path, *rest) in MODELS.items():
        data, size = build(art / path, *rest)
        (target / f"{capability}.glb").write_bytes(data)
        print(f"{capability}: {len(data) // 1024} KB, {np.round(size, 2)} m")


if __name__ == "__main__":
    main()
