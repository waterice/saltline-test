"""Build Saltline's harbor scout using Blender, then export its compact game mesh.

    blender --background --python tools/make_gull.py
    blender --background --python tools/make_gull.py -- --blend
    blender --background model/gull.blend --python tools/make_gull.py -- --from-scene

The script also runs with the official bpy wheel. The game frame is right +X,
up +Y, nose +Z. Each exported part's vertices are local to its pivot.
Edit body, wingL, or wingR in the scene and set solid Principled Base Colors
before re-exporting. Mesh modifiers and object transforms are included.
"""

import argparse
import json
import sys
from math import cos, pi, sin
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector


PALETTE = {
    "ivory": "#fff1cd",
    "porcelain": "#d3d9c7",
    "orange": "#ff6a25",
    "tangerine": "#ffab52",
    "slate": "#354d58",
    "graphite": "#192b39",
    "optic": "#3bf5ea",
    "glint": "#e5ffeb",
}
ROOT = Path(__file__).resolve().parents[1]


def linear(value):
    value = value / 255
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def create_materials():
    materials = []
    for name, color in PALETTE.items():
        material = bpy.data.materials.new(name)
        rgb = [linear(int(color[i:i + 2], 16)) for i in (1, 3, 5)]
        material.diffuse_color = (*rgb, 1)
        if material.node_tree is None:  # Older Blender releases default to a flat material.
            material.use_nodes = True
        shader = material.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value = (*rgb, 1)
        shader.inputs["Roughness"].default_value = .57
        materials.append(material)
    return materials


def blender_axes(point):
    x, y, z = point
    return x, -z, y


class Part:
    """A set of closed hard-surface shells sharing one animated pivot."""

    def __init__(self, name, pivot=(0, 0, 0)):
        self.name = name
        self.pivot = pivot
        self.vertices = []
        self.faces = []
        self.colors = []

    def shell(self, rings, panels, caps):
        """Build a loft; panels[band][edge] names each side's material."""
        base = len(self.vertices)
        sides = len(rings[0])
        for ring in rings:
            assert len(ring) == sides
            self.vertices.extend(ring)
        self.faces.append(tuple(range(base + sides - 1, base - 1, -1)))
        self.colors.append(caps[0])
        for band, materials in enumerate(panels):
            assert len(materials) == sides
            for edge, material in enumerate(materials):
                a = base + band * sides
                nxt = (edge + 1) % sides
                self.faces.append((a + edge, a + nxt, a + sides + nxt, a + sides + edge))
                self.colors.append(material)
        last = base + (len(rings) - 1) * sides
        self.faces.append(tuple(range(last, last + sides)))
        self.colors.append(caps[1])

    def as_blender_object(self, materials):
        points = [tuple(p[i] - self.pivot[i] for i in range(3)) for p in self.vertices]
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([blender_axes(p) for p in points], [], self.faces)
        for material in materials:
            mesh.materials.append(material)
        palette_names = list(PALETTE)
        for face, color in zip(mesh.polygons, self.colors):
            face.material_index = palette_names.index(color)

        # The wing streams are mirrored. Normalize winding across every shell.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = blender_axes(self.pivot)
        return obj


def octagonal_ring(z, y, width, height):
    rim = [(-.60, 1), (.60, 1), (1, .44), (1, -.42),
           (.57, -1), (-.57, -1), (-1, -.42), (-1, .44)]
    return [(x * width, y + dy * height, z) for x, dy in rim]


def round_ring(x, y, z, radius_x, radius_y, sides=10):
    return [(x + radius_x * cos(2 * pi * i / sides + pi / sides),
             y + radius_y * sin(2 * pi * i / sides + pi / sides), z)
            for i in range(sides)]


def wing_section(sign, x, y, front, back, thick):
    chord = front - back
    return [(sign * x, y + lift * thick, front - fraction * chord)
            for lift, fraction in [(0, 0), (1, .24), (.55, .92),
                                   (-.2, 1), (-.8, .62), (-.5, .055)]]


def build_body():
    body = Part("body")
    levels = [(-.49, .015, .045, .057), (-.30, .03, .13, .105),
              (-.13, .046, .19, .15), (.10, .064, .23, .173),
              (.29, .079, .188, .17), (.39, .068, .146, .127)]
    hull = []
    for band in range(len(levels) - 1):
        top = "orange" if 1 <= band <= 3 else "ivory"
        hull.append([top, "ivory", "orange", "slate", "graphite",
                     "slate", "orange", "ivory"])
    body.shell([octagonal_ring(*level) for level in levels], hull, ["graphite", "slate"])

    # A wide cyan camera eye in a deep hood makes the front legible at low resolution.
    eye_rings = [(.369, .133, .103), (.425, .141, .11), (.461, .112, .085),
                 (.469, .079, .060), (.483, .047, .035)]
    eye = [round_ring(0, .064, z, rx, ry) for z, rx, ry in eye_rings]
    body.shell(eye, [[color] * 10 for color in ["graphite", "slate", "graphite", "optic"]],
               ["graphite", "glint"])

    # A short split V-tail leaves daylight between its two vanes in profile.
    tail = [(.032, .047, -.26, -.45, .037), (.128, .09, -.34, -.53, .035),
            (.195, .136, -.46, -.63, .025), (.222, .159, -.57, -.666, .016)]
    for sign in (-1, 1):
        rings = [wing_section(sign, *station) for station in tail]
        panels = [["ivory", "orange", "ivory", "slate", "slate", "orange"],
                  ["ivory", "ivory", "ivory", "graphite", "slate", "ivory"],
                  ["graphite", "graphite", "slate", "graphite", "graphite", "graphite"]]
        body.shell(rings, panels, ["slate", "graphite"])

    # The little belly float softens the angular hull's silhouette.
    belly = [(-.20, -.063, .055, .050), (-.09, -.080, .112, .074),
             (.10, -.087, .117, .072), (.23, -.045, .051, .044)]
    body.shell([octagonal_ring(*level) for level in belly],
               [["slate", "slate", "graphite", "graphite", "graphite", "graphite",
                 "graphite", "slate"]] * 3, ["slate", "graphite"])
    return body


def build_wing(sign):
    part = Part("wingL" if sign < 0 else "wingR", (sign * .172, .067, -.038))
    # Stations form the bent arm, swept primaries, and narrow dark wingtips.
    stations = [(.155, .058, .135, -.232, .063), (.245, .09, .167, -.221, .074),
                (.405, .157, .180, -.211, .084), (.57, .228, .198, -.17, .070),
                (.65, .261, .202, -.144, .060), (.716, .248, .188, -.157, .054),
                (.94, .201, .115, -.224, .045), (1.02, .182, .078, -.240, .038),
                (1.08, .161, .048, -.259, .034), (1.225, .112, -.044, -.292, .027),
                (1.355, .041, -.177, -.300, .012)]
    bands = [("slate", "slate", "graphite"), ("ivory", "porcelain", "slate"),
             ("ivory", "ivory", "slate"), ("tangerine", "orange", "orange"),
             ("orange", "orange", "orange"), ("ivory", "ivory", "slate"),
             ("tangerine", "orange", "orange"), ("ivory", "ivory", "slate"),
             ("slate", "slate", "graphite"), ("graphite", "graphite", "graphite")]
    panels = [[leading, top, top, "graphite", under, leading]
              for leading, top, under in bands]
    part.shell([wing_section(sign, *station) for station in stations],
               panels, ["slate", "graphite"])
    return part


def game_values(vector):
    x, y, z = vector
    return [round(float(v), 4) or 0 for v in (x, z, -y)]


def color_hex(channels):
    def srgb(channel):
        c = min(max(channel, 0), 1)
        return 12.92 * c if c <= .0031308 else 1.055 * c ** (1 / 2.4) - .055
    return "#" + "".join(f"{round(255 * srgb(c)):02x}" for c in channels[:3])


def material_hex(material):
    viewport = color_hex(material.diffuse_color)
    nodes = material.node_tree.nodes if material.node_tree else []
    shader = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if shader is None or shader.inputs["Base Color"].is_linked:
        return viewport
    color = color_hex(shader.inputs["Base Color"].default_value)
    # Keep simple viewport-only edits to the original palette swatches as well.
    return viewport if color == PALETTE.get(material.name) else color


def export_part(obj, depsgraph, indices_by_name, palette):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        mesh.calc_loop_triangles()
        transform = evaluated.matrix_world.to_3x3()
        slots = []
        for material in mesh.materials:
            if material and material.name not in indices_by_name:
                indices_by_name[material.name] = len(palette)
                palette.append(material_hex(material))
            slots.append(indices_by_name[material.name] if material else 0)
        mirrored = transform.determinant() < 0
        faces = [tuple(reversed(t.vertices)) if mirrored else tuple(t.vertices)
                 for t in mesh.loop_triangles]
        return {
            "name": obj.name,
            "pivot": game_values(evaluated.matrix_world.translation),
            "positions": [v for vert in mesh.vertices for v in game_values(transform @ vert.co)],
            "indices": [i for face in faces for i in face],
            "materials": [slots[t.material_index] if slots else 0 for t in mesh.loop_triangles],
        }
    finally:
        evaluated.to_mesh_clear()


def frame_scene():
    view = -Vector(blender_axes((.62, .61, 1.57)))
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.region_3d.view_rotation = view.to_track_quat("-Z", "Y")
                space.region_3d.view_location = (0, 0, .065)
                space.region_3d.view_distance = 3.85
                space.region_3d.view_perspective = "ORTHO"
                space.shading.color_type = "MATERIAL"
                space.overlay.show_floor = False
                space.overlay.show_axis_x = False
                space.overlay.show_axis_y = False
                space.overlay.show_cursor = False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--blend", action="store_true", help="Also save an editable Blender scene.")
    mode.add_argument("--from-scene", action="store_true", help="Export edits from the open gull scene.")
    parser.add_argument("--output", type=Path, default=ROOT / "model")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    args.output.mkdir(parents=True, exist_ok=True)
    if args.from_scene:
        objects = []
        for name in ("body", "wingL", "wingR"):
            obj = bpy.context.scene.objects.get(name)
            if obj is None or obj.type != "MESH":
                parser.error(f"The open scene must contain a mesh object named {name!r}.")
            objects.append(obj)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        materials = create_materials()
        parts = [build_body(), build_wing(-1), build_wing(1)]
        objects = [part.as_blender_object(materials) for part in parts]
        if args.blend:
            frame_scene()
            bpy.ops.wm.save_as_mainfile(filepath=str((args.output / "gull.blend").resolve()), compress=True)
    indices_by_name = {name: index for index, name in enumerate(PALETTE)}
    palette = [material_hex(bpy.data.materials[name]) if name in bpy.data.materials else default
               for name, default in PALETTE.items()]
    depsgraph = bpy.context.evaluated_depsgraph_get()
    parts = [export_part(obj, depsgraph, indices_by_name, palette) for obj in objects]
    data = {"palette": palette, "parts": parts}
    output = args.output / "gull-mesh.json"
    output.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    triangles = sum(len(part["materials"]) for part in data["parts"])
    print(f"Wrote {output} ({output.stat().st_size} bytes, {triangles} triangles, Blender {bpy.app.version_string})")


if __name__ == "__main__":
    main()
