"""Build Saltline's breakwater defender using Blender, then export its compact game mesh.

    blender --background --python tools/make_jaeger.py
    blender --background --python tools/make_jaeger.py -- --blend
    blender --background model/jaeger.blend --python tools/make_jaeger.py -- --from-scene

The script also runs with the official bpy wheel. The game frame is right +X,
up +Y, nose +Z. Each exported part's vertices are local to its pivot.
Edit the six named body parts in the scene and set solid Principled Base Colors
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
    "iron": "#182735", "gunmetal": "#354854", "piston": "#92a7aa",
    "deep": "#28465f", "blue": "#436e8a", "edge": "#7197a6",
    "bone": "#e4d7b6", "ivory": "#fff0c8", "rust": "#bd4c23",
    "orange": "#ff7734", "heat": "#ffb444", "core": "#ffe39a", "visor": "#84f6ef",
}
PART_NAMES = ("body", "head", "armL", "armR", "legL", "legR")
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
        shader.inputs["Roughness"].default_value = .48
        shader.inputs["Metallic"].default_value = .34 if name in ("piston", "gunmetal", "iron") else .16
        if name in ("heat", "core", "visor"):
            shader.inputs["Emission Color"].default_value = (*rgb, 1)
            shader.inputs["Emission Strength"].default_value = .8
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

        # Normalize winding on the mirrored left/right armor shells.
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


def band(color, sides):
    return [color] * sides if isinstance(color, str) else color


def armor(part, sections, finishes, caps=None, *, round_sides=0):
    """Tapered cast plates built from transverse sections in game coordinates."""
    if round_sides:
        shape = [(cos(2 * pi * i / round_sides), sin(2 * pi * i / round_sides))
                 for i in range(round_sides)]
    else:
        shape = [(-.60, 1), (.60, 1), (1, .61), (1, -.53),
                 (.58, -1), (-.58, -1), (-1, -.53), (-1, .61)]
    rings = [[(x + px * w, y, z + pz * d) for px, pz in shape]
             for y, x, z, w, d in sections]
    panels = [band(color, len(shape)) for color in finishes]
    part.shell(rings, panels, caps or [panels[0][0], panels[-1][0]])


def plate(part, outline, depths, colors):
    """Press a convex front panel with an inset shoulder around its face."""
    cx = sum(p[0] for p in outline) / len(outline)
    cy = sum(p[1] for p in outline) / len(outline)
    back, bevel, face = depths
    front = [(cx + (x - cx) * .90, cy + (y - cy) * .90, face) for x, y in outline]
    if face - back < .065:
        part.shell([[(x, y, back) for x, y in outline], front],
                   [band(colors[1], len(front))], [colors[0], colors[2]])
        return
    rings = [[(x, y, depth) for x, y in outline] for depth in (back, bevel)]
    part.shell([*rings, front], [band(colors[0], len(front)), band(colors[1], len(front))],
               [colors[0], colors[2]])


def spindle(part, start, end, profile, colors, *, sides=10, cap=None):
    """Turn a cylinder along an arbitrary axis, with bands for seals and collars."""
    a, b = Vector(start), Vector(end)
    axis = (b - a).normalized()
    normal = Vector((0, 1, 0)) if abs(axis.y) < .9 else Vector((0, 0, 1))
    u = axis.cross(normal).normalized()
    v = axis.cross(u)
    rim = [u * cos((i + .5) * 2 * pi / sides) + v * sin((i + .5) * 2 * pi / sides)
           for i in range(sides)]
    rings = [[tuple(a.lerp(b, t) + radius * point) for point in rim] for t, radius in profile]
    part.shell(rings, [band(color, sides) for color in colors], [colors[0], cap or colors[-1]])


def piston(part, start, end, r):
    spindle(part, start, end, [(0, r * .85), (.09, r), (.55, r), (.59, r * .66),
                                (1, r * .66)], ["iron", "gunmetal", "edge", "piston"], sides=6)


def hinge(part, x, y, z, width, radius):
    spindle(part, (x - width / 2, y, z), (x + width / 2, y, z),
            [(0, radius * .68), (.10, radius), (.23, radius), (.77, radius),
             (.90, radius), (1, radius * .68)], ["piston", "deep", "iron", "deep", "piston"],
            sides=8, cap="piston")


def mirrored(outline, sign):
    return [(x * sign, y) for x, y in outline]


def build_body():
    body = Part("body")
    # A narrow articulated waist leaves a window between the hips and the ribs.
    armor(body, [(1.74, 0, -.02, .38, .23), (1.90, 0, .00, .65, .34),
                 (2.12, 0, .00, .67, .36), (2.24, 0, -.02, .43, .27)],
          ["gunmetal", "deep", "blue"], ["iron", "iron"])
    plate(body, [(-.38, 2.14), (-.31, 1.90), (0, 1.73), (.31, 1.90), (.38, 2.14)],
          (.23, .35, .39), ["deep", "edge", "blue"])
    armor(body, [(2.13, 0, -.02, .33, .24), (2.32, 0, -.045, .34, .27),
                 (2.57, 0, -.04, .46, .32), (2.77, 0, -.04, .54, .33)],
          ["iron", "gunmetal", "deep"])
    for y, w in [(2.24, .33), (2.36, .37), (2.49, .405)]:
        plate(body, [(-w, y + .14), (-w * .89, y + .025), (0, y - .033),
                     (w * .89, y + .025), (w, y + .14), (0, y + .077)],
              (.22, .30, .332), ["iron", "gunmetal", "edge"])
    # The upper hull widens into a heavy yoke, then drops to an exposed neck.
    armor(body, [(2.62, 0, -.055, .42, .30), (2.79, 0, -.06, .63, .42),
                 (3.17, 0, -.045, .82, .46), (3.53, 0, -.015, .96, .46),
                 (3.74, 0, -.04, .78, .35), (3.82, 0, -.04, .47, .28)],
          ["gunmetal", "deep", "blue", "blue", "edge"], ["iron", "gunmetal"])
    upper = [(.052, 3.70), (.29, 3.78), (.79, 3.70), (.90, 3.62),
             (.72, 3.36), (.40, 3.23), (.287, 3.45), (.077, 3.56)]
    rib = [(.37, 3.27), (.75, 3.41), (.73, 3.14), (.57, 2.87),
           (.21, 2.73), (.27, 2.92), (.38, 3.03)]
    hip = [(.34, 2.14), (.58, 2.23), (.79, 2.10), (.72, 1.85),
           (.54, 1.80), (.41, 1.91)]
    for s in (-1, 1):
        plate(body, mirrored(upper, s), (.27, .452, .513), ["deep", "edge", "bone"])
        plate(body, mirrored(rib, s), (.22, .374, .415), ["deep", "blue", "edge"])
        plate(body, mirrored(hip, s), (.085, .261, .293), ["iron", "deep", "blue"])
        for i in range(3):
            x, y = .49 + i * .102, 3.537 + i * .022
            plate(body, mirrored([(x, y), (x + .033, y + .013), (x + .071, y + .101),
                                  (x + .037, y + .096)], s),
                  (.504, .517, .523), ["iron", "gunmetal", "gunmetal"])
        piston(body, (s * .52, 2.07, .13), (s * .68, 2.86, .115), .064)
        # Rear heat exchangers with raised, individually ribbed cheeks.
        armor(body, [(2.69, s * .47, -.29, .15, .12), (2.85, s * .49, -.41, .21, .22),
                     (3.47, s * .54, -.40, .245, .26), (3.73, s * .54, -.40, .19, .23),
                     (3.79, s * .53, -.39, .14, .16)], ["iron", "deep", "edge", "blue"])
        for y in (2.96, 3.10, 3.24, 3.38):
            armor(body, [(y, s * .51, -.608, .14, .06), (y + .052, s * .51, -.627, .15, .05)],
                  ["gunmetal"])
        spindle(body, (s * .53, 3.66, -.42), (s * .53, 3.85, -.42),
                [(0, .147), (.72, .14), (.80, .117), (1, .109)],
                ["deep", "piston", "gunmetal"], cap="iron")
    # Nested circular rings, a bright aperture, and a six-lug retaining flange.
    spindle(body, (0, 3.16, .365), (0, 3.16, .660),
            [(0, .326), (.26, .355), (.41, .356), (.53, .306), (.63, .304),
             (.68, .253), (.76, .248), (.83, .217), (.88, .202), (.95, .15), (1, .105)],
            ["deep", "gunmetal", "piston", "iron", "rust", "orange", "iron", "heat",
             "orange", "heat"], sides=16, cap="core")
    for i in range(6):
        a = i * pi / 3 + pi / 6
        x, y = .315 * cos(a), 3.16 + .315 * sin(a)
        spindle(body, (x, y, .49), (x, y, .537), [(0, .026), (1, .023)], ["bone"], sides=6)
    spindle(body, (0, 3.72, .015), (0, 4.063, .015),
            [(0, .195), (.18, .223), (.25, .174), (.62, .173), (.72, .195), (1, .172)],
            ["gunmetal", "piston", "iron", "gunmetal", "piston"], sides=10)
    armor(body, [(3.752, 0, -.048, .43, .264), (3.850, 0, -.051, .351, .225),
                 (3.906, 0, -.048, .298, .208)], ["deep", "edge"], ["iron", "gunmetal"])
    plate(body, [(-.22, 3.43), (-.16, 3.51), (.16, 3.51), (.22, 3.43),
                 (.15, 3.36), (-.15, 3.36)], (-.41, -.50, -.53), ["iron", "gunmetal", "deep"])
    plate(body, [(-.125, 3.455), (.125, 3.455), (.096, 3.409), (-.096, 3.409)],
          (-.525, -.537, -.544), ["rust", "rust", "orange"])
    return body


def build_head():
    head = Part("head", (0, 3.97, .035))
    armor(head, [(3.94, 0, .039, .139, .144), (4.035, 0, .076, .228, .205),
                 (4.205, 0, .072, .286, .257), (4.367, 0, .054, .267, .237),
                 (4.475, 0, .03, .170, .168), (4.505, 0, .028, .094, .102)],
          ["gunmetal", "deep", "blue", "bone", "ivory"], ["iron", "bone"])
    brow = [(-.243, 4.309), (-.202, 4.353), (0, 4.366), (.202, 4.353),
            (.243, 4.309), (.201, 4.260), (0, 4.281), (-.201, 4.260)]
    visor = [(-.214, 4.265), (-.200, 4.290), (0, 4.307), (.200, 4.290),
             (.214, 4.265), (.124, 4.205), (0, 4.194), (-.124, 4.205)]
    plate(head, visor, (.238, .294, .324), ["iron", "gunmetal", "iron"])
    plate(head, [(x * .91, 4.265 + (y - 4.265) * .54) for x, y in visor],
          (.32, .328, .334), ["deep", "edge", "visor"])
    plate(head, brow, (.227, .304, .340), ["gunmetal", "blue", "ivory"])
    plate(head, [(-.136, 4.187), (0, 4.156), (.136, 4.187), (.114, 4.083),
                 (0, 4.037), (-.114, 4.083)], (.254, .290, .316), ["iron", "gunmetal", "edge"])
    for s in (-1, 1):
        spindle(head, (s * .236, 4.225, -.02), (s * .304, 4.225, -.02),
                [(0, .089), (.64, .089), (1, .067)], ["deep", "edge"], sides=8, cap="piston")
    return head


def build_arm(s):
    arm = Part("armL" if s < 0 else "armR", (s * .99, 3.57, -.012))
    # Concentric pin is visible below the round layered shoulder cowling.
    hinge(arm, s * 1.02, 3.56, .00, .48, .262)
    armor(arm, [(3.40, s * 1.11, -.035, .292, .313), (3.46, s * 1.11, -.026, .405, .394),
                (3.55, s * 1.12, -.018, .474, .420), (3.75, s * 1.105, -.025, .470, .407),
                (3.886, s * 1.085, -.05, .393, .341), (3.966, s * 1.055, -.07, .259, .223)],
          ["iron", "deep", "blue", "bone", "ivory"], ["iron", "bone"], round_sides=12)
    cheek = [(.81, 3.78), (1.12, 3.86), (1.45, 3.74), (1.54, 3.54),
             (1.35, 3.41), (1.00, 3.46), (.85, 3.58)]
    plate(arm, mirrored(cheek, s), (.199, .347, .409), ["deep", "blue", "bone"])
    if s > 0:
        plate(arm, mirrored([(1.20, 3.772), (1.28, 3.744), (1.10, 3.50), (1.02, 3.514)], s),
              (.403, .419, .425), ["rust", "orange", "orange"])
    piston(arm, (s * 1.17, 3.50, -.13), (s * 1.25, 2.79, -.09), .13)
    armor(arm, [(2.91, s * 1.25, -.06, .16, .155), (2.97, s * 1.25, -.07, .207, .203),
                (3.24, s * 1.21, -.07, .232, .237), (3.46, s * 1.155, -.07, .164, .17)],
          ["gunmetal", "blue", "deep"], round_sides=8)
    hinge(arm, s * 1.25, 2.84, .004, .46, .184)
    piston(arm, (s * 1.16, 3.24, .053), (s * 1.19, 2.79, .111), .061)
    if s > 0:
        # Right forearm is carried forwards, with a circular emitter at the muzzle.
        spindle(arm, (1.251, 2.83, .035), (1.313, 2.57, .788),
                [(0, .155), (.16, .19), (.27, .267), (.35, .283), (.64, .273), (.71, .254),
                 (.80, .253), (.86, .275), (.95, .266), (.985, .206), (1, .168)],
                ["iron", "gunmetal", "deep", "blue", "edge", "deep", "rust", "orange", "gunmetal", "iron"],
                sides=12, cap="iron")
        spindle(arm, (1.313, 2.57, .784), (1.317, 2.562, .819),
                [(0, .157), (.5, .127), (.7, .093), (1, .080)],
                ["gunmetal", "orange", "iron"], sides=12, cap="heat")
        for dx in (-.165, .165):
            piston(arm, (1.25 + dx, 2.88, .043), (1.299 + dx, 2.70, .510), .056)
    else:
        armor(arm, [(2.24, -1.32, .199, .16, .14), (2.34, -1.30, .166, .235, .204),
                    (2.60, -1.29, .102, .27, .24), (2.76, -1.26, .055, .239, .192),
                    (2.81, -1.25, .031, .155, .14)], ["gunmetal", "blue", "blue", "edge"])
        plate(arm, [(-1.54, 2.65), (-1.30, 2.73), (-1.10, 2.63), (-1.12, 2.39),
                    (-1.25, 2.31), (-1.47, 2.42)], (.202, .292, .329),
              ["deep", "edge", "bone"])
        armor(arm, [(1.994, -1.31, .224, .157, .125), (2.073, -1.32, .230, .195, .137),
                    (2.232, -1.32, .206, .19, .148), (2.277, -1.315, .193, .146, .126)],
              ["gunmetal", "deep", "gunmetal"])
        for i in range(4):
            x, y = -1.455 + .088 * i, 1.995 + abs(1.5 - i) * .018
            armor(arm, [(y - .044, x, .248, .035, .067), (y, x, .272, .044, .079),
                        (y + .114, x, .273, .044, .066)], ["iron", "piston"])
        spindle(arm, (-1.142, 2.170, .211), (-1.100, 2.052, .286),
                [(0, .069), (.72, .069), (1, .053)], ["deep", "gunmetal"], sides=8)
    return arm


def build_leg(s):
    leg = Part("legL" if s < 0 else "legR", (s * .50, 1.941, -.025))
    x = s * .54
    hinge(leg, s * .50, 1.91, -.015, .40, .197)
    armor(leg, [(1.16, x, .035, .17, .157), (1.28, x, .014, .233, .213),
                (1.66, s * .514, -.035, .304, .272), (1.81, s * .506, -.042, .278, .256),
                (1.90, s * .50, -.037, .164, .173)], ["gunmetal", "blue", "edge", "deep"])
    thigh = [(.323, 1.697), (.436, 1.811), (.678, 1.809), (.776, 1.635),
             (.681, 1.362), (.472, 1.253), (.380, 1.384)]
    plate(leg, mirrored(thigh, s), (.123, .211, .256), ["deep", "blue", "bone"])
    piston(leg, (s * .692, 1.727, -.090), (s * .684, 1.223, -.038), .065)
    hinge(leg, x, 1.132, .044, .526, .193)
    plate(leg, [(x - .178, 1.233), (x - .105, 1.307), (x + .128, 1.297),
                (x + .194, 1.190), (x + .131, 1.057), (x, 1.009), (x - .163, 1.075)],
          (.113, .238, .306), ["iron", "edge", "blue"])
    armor(leg, [(.285, s * .582, -.030, .163, .142), (.401, s * .58, -.083, .212, .205),
                (.75, s * .565, -.091, .263, .251), (.928, s * .553, -.050, .260, .244),
                (1.058, x, -.015, .174, .149)], ["iron", "blue", "deep", "gunmetal"])
    shin = [(.348, .973), (.47, 1.047), (.692, 1.023), (.764, .890),
            (.688, .48), (.58, .382), (.477, .452), (.397, .709)]
    plate(leg, mirrored(shin, s), (.052, .159, .215), ["deep", "edge", "blue"])
    plate(leg, mirrored([(.488, .912), (.531, .926), (.560, .576), (.525, .549)], s),
          (.208, .221, .224), ["rust", "rust", "orange"])
    for dx in (-.129, .129):
        piston(leg, (s * .58 + dx, .286, -.120), (x + dx, 1.052, -.203), .059)
    hinge(leg, s * .582, .309, -.036, .387, .120)
    # Broad articulated boots, with independent rubber sole and armored toe cap.
    armor(leg, [(.00, s * .59, .113, .238, .389), (.038, s * .59, .107, .283, .433),
                (.136, s * .59, .108, .282, .434), (.189, s * .589, .092, .255, .401)],
          ["iron", "gunmetal", "iron"])
    armor(leg, [(.131, s * .59, .13, .253, .395), (.188, s * .59, .133, .270, .401),
                (.259, s * .59, .103, .256, .355), (.363, s * .586, -.026, .174, .215)],
          ["deep", "blue", "edge"])
    armor(leg, [(.166, s * .59, .388, .198, .112), (.197, s * .59, .386, .224, .129),
                (.257, s * .59, .353, .192, .105)], ["gunmetal", "bone"])
    return leg

def game_values(vector):
    x, y, z = vector
    return [round(float(v), 3) or 0 for v in (x, z, -y)]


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
    view = -Vector(blender_axes((.67, .24, 1.65)))
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.region_3d.view_rotation = view.to_track_quat("-Z", "Y")
                space.region_3d.view_location = (0, 0, 2.22)
                space.region_3d.view_distance = 7.7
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
    mode.add_argument("--from-scene", action="store_true", help="Export edits from the open jaeger scene.")
    parser.add_argument("--output", type=Path, default=ROOT / "model")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    args.output.mkdir(parents=True, exist_ok=True)
    if args.from_scene:
        objects = []
        for name in PART_NAMES:
            obj = bpy.context.scene.objects.get(name)
            if obj is None or obj.type != "MESH":
                parser.error(f"The open scene must contain a mesh object named {name!r}.")
            objects.append(obj)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        materials = create_materials()
        parts = [build_body(), build_head(), build_arm(-1), build_arm(1), build_leg(-1), build_leg(1)]
        objects = [part.as_blender_object(materials) for part in parts]
        if args.blend:
            frame_scene()
            bpy.ops.wm.save_as_mainfile(filepath=str((args.output / "jaeger.blend").resolve()), compress=True)
    indices_by_name = {name: index for index, name in enumerate(PALETTE)}
    palette = [material_hex(bpy.data.materials[name]) if name in bpy.data.materials else default
               for name, default in PALETTE.items()]
    depsgraph = bpy.context.evaluated_depsgraph_get()
    parts = [export_part(obj, depsgraph, indices_by_name, palette) for obj in objects]
    data = {"palette": palette, "parts": parts}
    output = args.output / "jaeger-mesh.json"
    output.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    triangles = sum(len(part["materials"]) for part in data["parts"])
    print(f"Wrote {output} ({output.stat().st_size} bytes, {triangles} triangles, Blender {bpy.app.version_string})")


if __name__ == "__main__":
    main()
