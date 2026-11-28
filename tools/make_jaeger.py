"""Build Saltline's breakwater defender using Blender, then export its compact game mesh.

    blender --background --python tools/make_jaeger.py
    blender --background --python tools/make_jaeger.py -- --blend
    blender --background model/jaeger.blend --python tools/make_jaeger.py -- --from-scene

The script also runs with the official bpy wheel. The game frame is right +X,
up +Y, nose +Z. Each exported part's vertices are local to its pivot.
Edit the named rig meshes and their Principled surface finishes
before re-exporting. Mesh modifiers and object transforms are included.
"""

import argparse
from array import array
import base64
import json
import sys
from math import cos, pi, sin, radians
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector


# Physical coatings. Values are sRGB base color, roughness, metallic and emission intensity.
FINISHES = {
    "iron": ("#22292c", .67, .62, 0), "gunmetal": ("#454b4b", .46, .72, 0),
    "piston": ("#a3aba9", .26, .88, 0), "deep": ("#263945", .51, .49, 0),
    "blue": ("#455960", .42, .47, 0), "edge": ("#63737a", .39, .59, 0),
    "bone": ("#a8a99d", .56, .34, 0), "ivory": ("#cdc7ad", .54, .28, 0),
    "rust": ("#80533b", .67, .44, 0), "orange": ("#ad6437", .49, .31, 0),
    "heat": ("#ff7b32", .32, .24, 2.4), "core": ("#ffc066", .26, .18, 3.2),
    "visor": ("#7ee6df", .24, .20, 2.6), "rubber": ("#262829", .86, .05, 0),
    "brass": ("#93856a", .39, .68, 0), "glass": ("#203d49", .18, .67, 0),
    "blue2": ("#536774", .47, .44, 0), "soot": ("#333a3c", .77, .39, 0),
}
PALETTE = {name: values[0] for name, values in FINISHES.items()}
PARENTS = {"elbowL": "armL", "elbowR": "armR", "kneeL": "legL", "kneeR": "legR", "handL": "elbowL"}
PART_NAMES = ("body", "head", "armL", "armR", "legL", "legR", *PARENTS)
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
        shader.inputs["Roughness"].default_value = FINISHES[name][1]
        shader.inputs["Metallic"].default_value = FINISHES[name][2]
        if name in ("heat", "core", "visor"):
            shader.inputs["Emission Color"].default_value = (*rgb, 1)
            shader.inputs["Emission Strength"].default_value = FINISHES[name][3]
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
        self.bevels = []
        self.bevel = 0.0

    def shell(self, rings, panels, caps):
        """Build a loft; panels[band][edge] names each side's material."""
        base = len(self.vertices)
        sides = len(rings[0])
        for ring in rings:
            assert len(ring) == sides
            self.vertices.extend(ring)
            self.bevels.extend([self.bevel] * sides)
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
        bm.normal_update()
        rolled = {tuple(sorted(v.index for v in edge.verts)) for edge in bm.edges
                  if edge.calc_face_angle(0) > radians(26)}
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        for face in mesh.polygons:
            face.use_smooth = True
        mesh.set_sharp_from_angle(angle=radians(49))
        weights = mesh.attributes.new("bevel_weight_edge", "FLOAT", "EDGE")
        for edge in mesh.edges:
            a, b = edge.vertices
            if tuple(sorted((a,b))) in rolled:
                weights.data[edge.index].value = min(self.bevels[a], self.bevels[b])
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = blender_axes(self.pivot)
        bevel = obj.modifiers.new("Rolled plate edges", "BEVEL")
        bevel.limit_method = "WEIGHT"
        bevel.width = .018
        bevel.segments = 2
        bevel.harden_normals = True
        normal = obj.modifiers.new("Cast weighted normals", "WEIGHTED_NORMAL")
        normal.mode = "FACE_AREA_WITH_ANGLE"
        normal.keep_sharp = True
        normal.weight = 55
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
    part.bevel = .63 if round_sides == 0 else .30
    part.shell(rings, panels, caps or [panels[0][0], panels[-1][0]])
    part.bevel = 0


def plate(part, outline, depths, colors):
    """Press a convex front panel with an inset shoulder around its face."""
    cx = sum(p[0] for p in outline) / len(outline)
    cy = sum(p[1] for p in outline) / len(outline)
    back, bevel, face = depths
    part.bevel = .70 if abs(face - back) > .05 else 0
    front = [(cx + (x - cx) * .90, cy + (y - cy) * .90, face) for x, y in outline]
    if face - back < .065:
        part.shell([[(x, y, back) for x, y in outline], front],
                   [band(colors[1], len(front))], [colors[0], colors[2]])
        part.bevel = 0
        return
    rings = [[(x, y, depth) for x, y in outline] for depth in (back, bevel)]
    part.shell([*rings, front], [band(colors[0], len(front)), band(colors[1], len(front))],
               [colors[0], colors[2]])
    part.bevel = 0


def spindle(part, start, end, profile, colors, *, sides=18, cap=None):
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
                                (1, r * .66)], ["iron", "gunmetal", "edge", "piston"], sides=12)


def hinge(part, x, y, z, width, radius):
    spindle(part, (x - width / 2, y, z), (x + width / 2, y, z),
            [(0, radius * .68), (.10, radius), (.23, radius), (.77, radius),
             (.90, radius), (1, radius * .68)], ["piston", "deep", "iron", "deep", "piston"],
            sides=18, cap="piston")


def mirrored(outline, sign):
    return [(x * sign, y) for x, y in outline]


def rod(part, a, b, radius, finish, *, sides=8):
    spindle(part, a, b, [(0, radius * .85), (.08, radius), (.92, radius), (1, radius * .85)],
            [finish, finish, finish], sides=sides)


def fastener(part, x, y, z, size=.020, facing=1):
    """Countersunk steel socket and its dark hexagonal drive."""
    spindle(part, (x, y, z), (x, y, z + facing * size * .29),
            [(0, size), (.55, size), (.80, size * .77), (1, size * .49)],
            ["iron", "piston", "gunmetal"], sides=8, cap="iron")


def conduit(part, start, control1, control2, end, radius, finish="rubber", clips=2):
    """A formed hydraulic line consisting of a swept tube and separate metal ferrules."""
    a, b, c, d = map(Vector, (start, control1, control2, end))
    rings, stations = [], []
    steps = 12
    for i in range(steps + 1):
        t = i / steps
        h = 1 - t
        center = a * h**3 + b * (3 * h*h*t) + c * (3 * h*t*t) + d * t**3
        tangent = ((b-a) * (3*h*h) + (c-b) * (6*t*h) + (d-c) * (3*t*t)).normalized()
        reference = Vector((1, 0, 0)) if abs(tangent.x) < .88 else Vector((0, 0, 1))
        u = tangent.cross(reference).normalized()
        v = tangent.cross(u)
        rings.append([tuple(center + radius * (u*cos(j*pi/4) + v*sin(j*pi/4))) for j in range(8)])
        stations.append((center, tangent))
    part.shell(rings, [[finish]*8 for _ in range(steps)], [finish, finish])
    for i in ([0, steps] if clips == 2 else [0, steps//2, steps]):
        center, tangent = stations[i]
        rod(part, center - tangent * radius, center + tangent * radius, radius * 1.31, "gunmetal")


def annulus(part, x, y, profile, colors, sides):
    """Lathe a genuinely hollow flange around a forward-facing shaft."""
    base = len(part.vertices)
    for z, radius in profile:
        for i in range(sides):
            theta = 2*pi*i/sides
            part.vertices.append((x + radius*cos(theta), y + radius*sin(theta), z))
            part.bevels.append(0)
    for row in range(len(profile)):
        nxt = (row+1) % len(profile)
        for i in range(sides):
            j = (i+1) % sides
            part.faces.append((base + row*sides+i, base + row*sides+j,
                               base + nxt*sides+j, base + nxt*sides+i))
            part.colors.append(colors[row])


def turbine(body):
    y = 3.16
    spindle(body, (0,y,.362), (0,y,.55), [(0,.325),(.28,.373),(.47,.371),(.57,.33),(1,.315)],
            ["iron","deep","gunmetal","rubber"], sides=48, cap="iron")
    annulus(body, 0, y, [(.483,.363),(.503,.379),(.555,.373),(.579,.351),
                         (.579,.307),(.563,.293),(.519,.293),(.49,.314)],
            ["iron","blue","edge","gunmetal","piston","iron","gunmetal","deep"], 54)
    for i in range(24):
        a = i * 2*pi/24
        outline = [(0.131, a+.032),(.167,a+.15),(.280,a+.19),(.285,a+.114),(.190,a+.035)]
        ring = [(r*cos(t), y+r*sin(t)) for r,t in outline]
        plate(body, ring, (.554,.570,.577), ["iron","piston","brass" if i%4==0 else "gunmetal"])
    annulus(body, 0, y, [(.554,.29),(.560,.295),(.577,.296),(.580,.279),(.568,.275)],
            ["rust","brass","edge","iron","gunmetal"], 54)
    annulus(body, 0, y, [(.554,.148),(.568,.158),(.594,.156),(.602,.143),
                         (.603,.126),(.596,.119),(.565,.119)],
            ["deep","gunmetal","piston","brass","edge","iron","gunmetal"], 40)
    spindle(body, (0,y,.55),(0,y,.603),[(0,.119),(.58,.12),(.83,.106),(1,.08)],
            ["rust","heat","orange"], sides=36, cap="core")
    for i in range(12):
        a = (i+.5)*pi/6
        x, yy = .329*cos(a), y+.329*sin(a)
        fastener(body, x, yy, .579, .0165)
        if i%2 == 0:
            dx, dy = .244*cos(a), .244*sin(a)
            spindle(body,(dx, y+dy,.554),(dx,y+dy,.581),[(0,.018),(1,.013)],
                    ["rust"], sides=8, cap="heat")
    for x in (-.039, .039):
        rod(body, (x-.012,y-.093,.610),(x+.012,y+.093,.610),.007,"gunmetal")


def hull_details(body):
    # Forward-canted neck guard and divided clavicle. Panel tiers cast real shadows.
    for s in (-1, 1):
        plate(body, mirrored([(.14,3.795),(.34,3.892),(.80,3.788),(.891,3.733),
                              (.715,3.735),(.377,3.822),(.208,3.755)],s),
              (.105,.346,.407), ["iron","gunmetal","blue2"])
        plate(body, mirrored([(.316,3.654),(.722,3.697),(.829,3.626),(.734,3.527),
                              (.439,3.479),(.387,3.545)],s), (.491,.526,.55),
              ["rubber","deep","blue"])
        plate(body, mirrored([(.47,3.663),(.70,3.688),(.733,3.674),(.482,3.633)],s),
              (.539,.554,.556), ["deep","ivory","bone"])
        for i in range(4):
            x, yy = s*(.487+i*.071),3.542+.011*i
            plate(body, [(x-.016,yy),(x+.018,yy+.005),(x+.033,yy+.052),(x+.004,yy+.049)],
                  (.548,.552,.558), ["iron","gunmetal","iron"])
        for x, yy in [(.21,3.638),(.786,3.637),(.713,3.416),(.605,2.947),(.446,2.484)]:
            fastener(body,s*x,yy,.52 if yy>3.4 else .403)
        # Stacked intercostal castings terminate in an exposed underarm actuator.
        for i in range(3):
            yy=2.77+i*.117
            outline = [(.341,yy+.085),(.582,yy+.198),(.738,yy+.236),(.700,yy+.143),
                       (.521,yy+.060),(.363,yy+.016)]
            plate(body,mirrored(outline,s),(.218,.383,.438+i*.005),["iron","gunmetal","blue2" if i==2 else "blue"])
        for i in range(3):
            xx=.295+i*.062
            conduit(body,(s*xx,2.67,.284),(s*(xx+.12),2.57,.352),(s*(xx+.04),2.40,.290),
                    (s*(xx-.019),2.229,.234),.017+i*.002,"rubber")
        # Rear radiator with narrowed lower aperture and removable vanes.
        for i in range(7):
            yy=2.975+i*.077
            plate(body,mirrored([(.355,yy),(.637,yy+.013),(.659,yy+.039),(.378,yy+.032)],s),
                  (-.61,-.663,-.697),["iron","piston","gunmetal"])
        for i in range(2):
            xx=.24+i*.065
            conduit(body,(s*xx,3.70,-.31),(s*(xx+.04),3.46,-.62),(s*(xx+.06),2.85,-.65),
                    (s*(xx-.04),2.53,-.281),.023)
        plate(body,mirrored([(.72,3.72),(.81,3.97),(.92,4.049),(1.00,4.009),
                             (.926,3.758),(.828,3.684)],s),(-.415,-.06,.029),["iron","edge","blue"])
    plate(body,[(-.29,2.121),(.293,2.121),(.253,2.054),(-.25,2.054)],(.328,.384,.394),["iron","gunmetal","deep"])
    for x in (-.196,-.066,.066,.196):
        fastener(body,x,2.089,.394,.016)
    # Serial lettering and factory witness marks are cut as solid stencils.
    stencil(body, "B04", (-.699, 3.579, .557), .069, "bone")
    for i in range(5):
        x=.494+i*.029
        strip(body,(x,3.575),(x+.012,3.608),.006,.558,"bone" if i<4 else "orange")
    for i in range(4):
        y=2.82+i*.131
        plate(body,[(-.203,y+.066),(-.132,y+.127),(.135,y+.127),(.207,y+.063),
                    (.144,y-.003),(-.135,y-.003)],(-.38,-.50,-.548),
              ["rubber","gunmetal","deep" if i%2 else "blue"])
        for x in (-.102,.102):
            fastener(body,x,y+.062,-.545,.014,-1)
    for s in (-1,1):
        conduit(body,(s*.266,3.60,-.458),(s*.356,3.254,-.608),
                (s*.276,2.698,-.575),(s*.174,2.344,-.291),.029,"rubber",3)


def helmet(head):
    # The pilot compartment is a narrow swept armored cowl sunk into its gimbal.
    armor(head,[(3.90,0,.065,.132,.125),(4.029,0,.098,.197,.193),(4.155,0,.113,.242,.234),
                (4.288,0,.088,.259,.246),(4.393,0,.025,.225,.229),(4.447,0,-.045,.136,.178)],
          ["iron","gunmetal","deep","blue","blue2"], ["iron","blue"], round_sides=16)
    for s in (-1,1):
        outline=[(.014,4.387),(.13,4.411),(.255,4.329),(.274,4.245),(.220,4.225),
                 (.109,4.268),(.010,4.253)]
        plate(head,mirrored(outline,s),(.167,.303,.374),["iron","deep","blue2"])
        glazing = [(.013,4.244),(.112,4.258),(.220,4.215),(.187,4.170),(.082,4.190),(.014,4.205)]
        plate(head,mirrored(glazing,s),(.255,.333,.353),["iron","gunmetal","glass"])
        slit = [(.024,4.233),(.109,4.244),(.192,4.216),(.168,4.207),(.103,4.221),(.024,4.216)]
        plate(head,mirrored(slit,s),(.345,.353,.357),["glass","glass","visor"])
        cheek=[(.244,4.207),(.239,4.138),(.11,4.021),(.052,4.018),(.081,4.125),(.166,4.182)]
        plate(head,mirrored(cheek,s),(.146,.279,.325),["rubber","blue","gunmetal"])
        for i in range(3):
            x,y=s*(.088+.013*i),4.078+.024*i
            rod(head,(x,y,.325),(x+s*.043,y+.018,.331),.006,"piston",sides=6)
        spindle(head,(s*.203,4.197,-.002),(s*.296,4.197,-.002),
                [(0,.092),(.52,.092),(.76,.086),(.88,.071),(1,.064)],
                ["iron","piston","deep","gunmetal"],sides=18,cap="deep")
        conduit(head,(s*.207,4.163,-.112),(s*.283,4.113,-.128),(s*.224,4.049,-.155),
                (s*.137,3.962,-.099),.016)
    plate(head,[(-.048,4.434),(0,4.478),(.046,4.433),(.038,4.282),(0,4.251),(-.032,4.286)],
          (.02,.243,.354),["deep","edge","blue"])
    plate(head,[(-.063,4.179),(0,4.204),(.063,4.179),(.072,4.099),(0,4.013),(-.071,4.096)],
          (.23,.315,.346),["iron","blue","gunmetal"])
    for i in range(4):
        yy=4.083+i*.022
        plate(head,[(-.038,yy),(.039,yy),(.042,yy+.009),(-.042,yy+.009)],
              (.342,.347,.349),["iron","gunmetal","iron"])


def shoulder_mantle(arm, s):
    # Three independent overlapping pauldrons arc from the neck yoke to the deltoid.
    armor(arm,[(3.37,s*1.14,-.024,.282,.294),(3.48,s*1.14,-.036,.397,.342),
               (3.63,s*1.145,-.057,.425,.359),(3.77,s*1.12,-.095,.371,.305),
               (3.859,s*1.14,-.083,.252,.248)],["gunmetal","iron","deep","gunmetal"],round_sides=20)
    mantle=[(.779,3.798),(.937,3.940),(1.211,3.926),(1.538,3.705),(1.58,3.588),
            (1.439,3.628),(1.172,3.775),(.999,3.794),(.811,3.704)]
    for i in range(3):
        outline=[(x+(i*.05 if x>1.10 else i*.018), y-i*.108) for x,y in mantle]
        plate(arm,mirrored(outline,s),(-.311+i*.053,.193+i*.051,.261+i*.049),
              ["iron","gunmetal","blue2" if i==0 else "blue" if i==1 else "deep"])
    panel=[(.943,3.828),(1.074,3.879),(1.263,3.840),(1.369,3.747),(1.213,3.807),(1.074,3.827)]
    plate(arm,mirrored(panel,s),(.231,.264,.272),["iron","edge","blue"])
    for i in range(4):
        x,y=1.36+i*.048,3.689-i*.028
        plate(arm,mirrored([(x,y),(x+.024,y-.012),(x+.037,y+.043),(x+.010,y+.06)],s),
              (.260,.273,.279),["deep","bone","bone" if i<3 else "orange"])
    for i in range(3):
        fastener(arm,s*(.949+i*.236),3.709-i*.035,.331,.017)
    if s > 0:
        stencil(arm,"07",(1.017,3.604,.365),.073,"ivory")
    # A peripheral lifting handle, plus flexible bundles from the shoulder to the upper arm.
    conduit(arm,(s*.888,3.841,-.10),(s*.930,4.013,-.009),(s*1.095,4.007,-.048),
            (s*1.138,3.857,-.140),.026,"gunmetal")
    for i in range(3):
        x=s*(1.12+i*.071)
        conduit(arm,(x,3.477,.123),(x+s*.045,3.383,.239),(x+s*.045,3.219,.202),
                (x+s*.038,2.948,.088),.019,"rubber")
    for i in range(3):
        yy=3.10+i*.092
        plate(arm,mirrored([(1.031,yy),(1.292,yy+.086),(1.357,yy+.051),(1.083,yy-.033)],s),
              (.057,.140,.174),["iron","gunmetal","blue"])


def emitter(arm):
    # A fictional induction array: the close view reveals a ribbed shroud, three
    # independently jacketed emitters, a black recessed aperture and cable loom.
    spindle(arm,(1.25,2.83,.012),(1.31,2.578,.755),
            [(0,.154),(.09,.190),(.22,.210),(.26,.256),(.43,.281),(.58,.278),(.71,.222),(.95,.218),(1,.190)],
            ["iron","piston","gunmetal","deep","blue","blue2","gunmetal","iron"],
            sides=24,cap="iron")
    for i in range(6):
        z=.262+.072*i
        spindle(arm,(1.264+i*.0057,2.753-i*.024,z),(1.267+i*.0057,2.740-i*.024,z+.033),
                [(0,.239),(.20,.271),(.67,.272),(1,.246)],["iron","gunmetal","piston"],
                sides=22)
    for i in range(3):
        a=i*2*pi/3+pi/2
        dx=.121*cos(a); dy=.105*sin(a)
        spindle(arm,(1.29+dx,2.658+dy,.541),(1.317+dx,2.562+dy,.836),
                [(0,.079),(.22,.080),(.28,.067),(.66,.068),(.76,.086),(.91,.086),(1,.065)],
                ["iron","piston","gunmetal","iron","gunmetal","edge"],sides=18,cap="iron")
        spindle(arm,(1.317+dx,2.562+dy,.835),(1.318+dx,2.559+dy,.847),
                [(0,.048),(1,.035)],["gunmetal"],sides=16,cap="rust")
    annulus(arm,1.317,2.562,[(.768,.235),(.789,.240),(.812,.233),(.817,.206),
                              (.809,.198),(.776,.196)],["deep","blue","edge","gunmetal","iron","deep"],36)
    for sign in (-1,1):
        piston(arm,(1.246+sign*.204,2.789,.13),(1.313+sign*.212,2.64,.541),.050)
        conduit(arm,(1.250+sign*.131,2.854,-.044),(1.290+sign*.341,2.921,.104),
                (1.30+sign*.294,2.703,.419),(1.297+sign*.207,2.672,.591),.032)
    for i in range(5):
        z=.18+i*.068
        rod(arm,(1.21,3.027-i*.017,z),(1.345,3.005-i*.017,z+.012),.021,"gunmetal")


def arm_details(arm):
    for i in range(3):
        x=-1.482+i*.124
        plate(arm,[(x,2.562),(x+.065,2.612),(x+.102,2.594),(x+.050,2.406),(x+.007,2.387)],
              (.301,.330,.352),["iron","gunmetal","blue"])
        fastener(arm,x+.037,2.522,.352,.014)
    for dx in (-.15,.12):
        conduit(arm,(-1.25+dx,2.761,-.03),(-1.35+dx,2.624,-.22),
                (-1.36+dx,2.42,-.151),(-1.321+dx,2.281,.108),.028)


def gauntlet(hand):
    armor(hand,[(2.011,-1.319,.245,.164,.099),(2.059,-1.317,.241,.205,.135),
                (2.183,-1.321,.221,.214,.143),(2.264,-1.319,.192,.155,.116)],
          ["iron","gunmetal","deep"])
    palm=[(-1.502,2.162),(-1.425,2.234),(-1.223,2.231),(-1.149,2.170),
          (-1.157,2.079),(-1.281,2.042),(-1.474,2.064)]
    plate(hand,palm,(.296,.351,.365),["iron","deep","blue2"])
    # Each digit has a knuckle drum, phalanx plates and a curled pad.
    for i in range(4):
        x=-1.465+i*.091
        off=.016*abs(1.3-i)
        a=Vector((x,2.080,.284)); b=Vector((x-.002,1.964+off,.315))
        c=Vector((x+.005,1.884+off*1.5,.267)); d=Vector((x+.009,1.857+off*1.5,.194))
        for start,end,radius in [(a,b,.055),(b,c,.047),(c,d,.041)]:
            spindle(hand,start,end,[(0,radius*.64),(.18,radius),(.74,radius),(.89,radius*.77),(1,radius*.66)],
                    ["iron","blue","gunmetal","piston"],sides=10)
            rod(hand,start+Vector((-.043,0,0)),start+Vector((.043,0,0)),radius*.56,"gunmetal",sides=10)
    for a,b,r in [((-1.117,2.169,.214),(-1.077,2.084,.268),.069),
                  ((-1.077,2.084,.268),(-1.105,1.995,.249),.054)]:
        spindle(hand,a,b,[(0,r*.72),(.2,r),(.69,r),(.9,r*.81),(1,r*.69)],
                ["iron","blue","gunmetal","piston"],sides=10)


def leg_details(thigh, calf, s):
    for i in range(3):
        yy=1.42+i*.103
        plate(thigh,mirrored([(.367,yy+.075),(.483,yy+.158),(.691,yy+.144),
                               (.686,yy+.10),(.518,yy+.077),(.391,yy+.008)],s),
              (.183,.251,.277+i*.004),["rubber","deep","blue2"])
        x=.710+i*.023
        piston(thigh,(s*x,1.786,-.061+i*.042),(s*(x+.024),1.287,.014+i*.038),.031)
    plate(thigh,mirrored([(.386,1.747),(.45,1.790),(.563,1.776),(.499,1.733)],s),
          (.242,.264,.272),["deep","bone","bone"])
    for x,yy in [(.425,1.657),(.664,1.625),(.512,1.340)]:
        fastener(thigh,s*x,yy,.274,.015)
    for i in range(3):
        x=s*(.509+i*.053)
        conduit(thigh,(x,1.863,-.183),(x+s*.009,1.639,-.371),
                (x+s*.052,1.382,-.319),(x+s*.038,1.137,-.123),.021)
    for s2 in (-1,1):
        dx=s2*.17
        plate(calf,mirrored([(.548+dx,1.005),(.623+dx,.935),(.613+dx,.692),(.571+dx,.587),
                            (.517+dx,.708)],s),(.006,.168,.201),["iron","gunmetal","deep"])
        conduit(calf,(s*(.55+dx),1.063,-.102),(s*(.56+dx),.957,-.389),
                (s*(.57+dx),.526,-.354),(s*(.59+dx),.338,-.143),.030)
    for i in range(4):
        yy=.545+i*.087
        plate(calf,mirrored([(.438,yy+.025),(.555,yy+.105),(.684,yy+.084),
                            (.661,yy+.046),(.553,yy+.061),(.462,yy-.002)],s),
              (.192,.221,.246),["iron","edge","blue"])
    for i in range(3):
        x=s*(.438+i*.150)
        armor(calf,[(.127,x,.445,.07,.092),(.159,x,.462,.075,.106),
                    (.217,x,.448,.069,.085),(.241,x,.406,.051,.056)],
              ["rubber","gunmetal","blue2"])
        fastener(calf,x,.177,.558,.012)
    for i in range(4):
        yy=.075
        z=-.21+i*.137
        spindle(calf,(s*.866,yy,z),(s*.903,yy,z),[(0,.035),(1,.028)],["gunmetal"],sides=8)
    for x,yy,zz in [(.423,1.207,.302),(.660,1.196,.302),(.637,.872,.243),(.514,.548,.238)]:
        fastener(calf,s*x,yy,zz,.017)
    for y,z,x,r in [(1.132,.044,.804,.131),(.309,-.036,.778,.078)]:
        spindle(calf,(s*(x-.006),y,z),(s*(x+.022),y,z),
                [(0,r),(.34,r),(.49,r*.87),(.69,r*.63),(1,r*.55)],
                ["iron","piston","gunmetal","deep"],sides=18,cap="gunmetal")
        for i in range(5):
            theta=i*2*pi/5+pi/2
            yy, zz=y+r*.76*sin(theta), z+r*.76*cos(theta)
            spindle(calf,(s*(x+.011),yy,zz),(s*(x+.022),yy,zz),
                    [(0,r*.095),(1,r*.077)],["iron"],sides=6,cap="piston")


def strip(part, a, b, width, z, finish):
    dx,dy=b[0]-a[0],b[1]-a[1]
    length=(dx*dx+dy*dy)**.5
    nx,ny=-dy/length*width*.5,dx/length*width*.5
    outline=[(a[0]+nx,a[1]+ny),(b[0]+nx,b[1]+ny),(b[0]-nx,b[1]-ny),(a[0]-nx,a[1]-ny)]
    plate(part,outline,(z-.0018,z-.0005,z),[finish,finish,finish])


def stencil(part, text, origin, height, finish):
    x,y,z=origin
    # Segmented dockyard identification font. Physical paint marks survive export.
    lines=[((.09,1),(.62,1)),((.69,.92),(.69,.58)),((.69,.43),(.69,.085)),
           ((.61,0),(.09,0)),((0,.086),(0,.43)),((0,.58),(0,.92)),((.073,.50),(.609,.50))]
    glyphs={"0":[0,1,2,3,4,5],"4":[1,2,5,6],"7":[0,1,2],"B":[0,1,2,3,4,5,6]}
    for char in text:
        for edge in glyphs[char]:
            a,b=lines[edge]
            strip(part,(x+a[0]*height,y+a[1]*height),(x+b[0]*height,y+b[1]*height),
                  height*.115,z,finish)
        x+=height*.93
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
        plate(body, mirrored(upper, s), (.27, .452, .513), ["deep", "gunmetal", "blue2"])
        plate(body, mirrored(rib, s), (.22, .374, .415), ["deep", "blue", "edge"])
        plate(body, mirrored(hip, s), (.085, .261, .293), ["iron", "deep", "gunmetal"])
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
    turbine(body)
    spindle(body, (0, 3.72, .015), (0, 4.063, .015),
            [(0, .195), (.18, .223), (.25, .174), (.62, .173), (.72, .195), (1, .172)],
            ["gunmetal", "piston", "iron", "gunmetal", "piston"], sides=10)
    armor(body, [(3.752, 0, -.048, .43, .264), (3.850, 0, -.051, .351, .225),
                 (3.906, 0, -.048, .298, .208)], ["deep", "edge"], ["iron", "gunmetal"])
    plate(body, [(-.22, 3.43), (-.16, 3.51), (.16, 3.51), (.22, 3.43),
                 (.15, 3.36), (-.15, 3.36)], (-.41, -.50, -.53), ["iron", "gunmetal", "deep"])
    plate(body, [(-.125, 3.455), (.125, 3.455), (.096, 3.409), (-.096, 3.409)],
          (-.525, -.537, -.544), ["rust", "rust", "orange"])
    hull_details(body)
    return body


def build_head():
    head = Part("head", (0, 3.97, .035))
    helmet(head)
    return head


def build_arm(s):
    arm = Part("armL" if s < 0 else "armR", (s * .99, 3.57, -.012))
    # Concentric pin is visible below the round layered shoulder cowling.
    hinge(arm, s * 1.02, 3.56, .00, .48, .262)
    shoulder_mantle(arm, s)
    piston(arm, (s * 1.17, 3.50, -.13), (s * 1.25, 2.79, -.09), .13)
    armor(arm, [(2.91, s * 1.25, -.06, .16, .155), (2.97, s * 1.25, -.07, .207, .203),
                (3.24, s * 1.21, -.07, .232, .237), (3.46, s * 1.155, -.07, .164, .17)],
          ["gunmetal", "blue", "deep"], round_sides=8)
    upper = arm
    arm = Part("elbowL" if s < 0 else "elbowR", (s * 1.25, 2.84, .004))
    hinge(arm, s * 1.25, 2.84, .004, .46, .184)
    piston(arm, (s * 1.16, 3.24, .053), (s * 1.19, 2.79, .111), .061)
    if s > 0:
        emitter(arm)
    else:
        armor(arm, [(2.24, -1.32, .199, .16, .14), (2.34, -1.30, .166, .235, .204),
                    (2.60, -1.29, .102, .27, .24), (2.76, -1.26, .055, .239, .192),
                    (2.81, -1.25, .031, .155, .14)], ["gunmetal", "blue", "blue", "edge"])
        plate(arm, [(-1.54, 2.65), (-1.30, 2.73), (-1.10, 2.63), (-1.12, 2.39),
                    (-1.25, 2.31), (-1.47, 2.42)], (.202, .292, .329),
              ["deep", "gunmetal", "blue2"])
        arm_details(arm)
    parts = [upper, arm]
    if s < 0:
        hand = Part("handL", (-1.32, 2.23, .205))
        gauntlet(hand)
        parts.append(hand)
    return parts


def build_leg(s):
    leg = Part("legL" if s < 0 else "legR", (s * .50, 1.941, -.025))
    x = s * .54
    hinge(leg, s * .50, 1.91, -.015, .40, .197)
    armor(leg, [(1.16, x, .035, .17, .157), (1.28, x, .014, .233, .213),
                (1.66, s * .514, -.035, .304, .272), (1.81, s * .506, -.042, .278, .256),
                (1.90, s * .50, -.037, .164, .173)], ["gunmetal", "blue", "edge", "deep"])
    thigh = [(.323, 1.697), (.436, 1.811), (.678, 1.809), (.776, 1.635),
             (.681, 1.362), (.472, 1.253), (.380, 1.384)]
    plate(leg, mirrored(thigh, s), (.123, .211, .256), ["deep", "gunmetal", "blue"])
    piston(leg, (s * .692, 1.727, -.090), (s * .684, 1.223, -.038), .065)
    upper = leg
    leg = Part("kneeL" if s < 0 else "kneeR", (x, 1.132, .044))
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
                (.257, s * .59, .353, .192, .105)], ["gunmetal", "blue"])
    leg_details(upper, leg, s)
    return [upper, leg]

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


def oct_normal(v):
    x, y, z = v.x, v.z, -v.y
    divisor = abs(x) + abs(y) + abs(z)
    if divisor < 1e-10:
        return (0, 0)
    x, y = x / divisor, y / divisor
    if z < 0:
        x, y = (1-abs(y)) * (1 if x >= 0 else -1), (1-abs(x)) * (1 if y >= 0 else -1)
    return round(x*127), round(y*127)


def packed(values):
    if sys.byteorder != "little" and values.itemsize > 1:
        values.byteswap()
    return base64.b64encode(values.tobytes()).decode("ascii")


def export_part(obj, depsgraph, indices_by_name, palette):
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    try:
        mesh.calc_loop_triangles()
        transform = evaluated.matrix_world.to_3x3()
        normal_matrix = transform.inverted_safe().transposed()
        slots = []
        for material in mesh.materials:
            if material and material.name not in indices_by_name:
                indices_by_name[material.name] = len(palette)
                palette.append(material_hex(material))
            slots.append(indices_by_name[material.name] if material else 0)
        mirrored = transform.determinant() < 0
        vertices = [transform @ v.co for v in mesh.vertices]
        maximum = max((max(abs(axis) for axis in v) for v in vertices), default=1)
        quantizer = max(1, min(24000, int(32762/max(.001, maximum))))
        quantized = [tuple(round(value * quantizer) for value in (v.x,v.z,-v.y)) for v in vertices]
        smooth = [(normal_matrix @ corner.vector).normalized() for corner in mesh.corner_normals]
        normals = [oct_normal(normal) for normal in smooth]
        lookup, pos, norm, color, indices = {}, array('h'), array('b'), array('B'), array('H')
        for t in mesh.loop_triangles:
            corners = list(zip(t.vertices, t.loops))
            coords = [quantized[vid] for vid, _ in corners]
            # Very small bevel corners can quantize to a line at game precision.
            geometric = (Vector(coords[1])-Vector(coords[0])).cross(Vector(coords[2])-Vector(coords[0]))
            if geometric.length_squared == 0:
                continue
            geometric = Vector(blender_axes(geometric.normalized())) * (-1 if mirrored else 1)
            # Tiny bevel mitres on sharp concavities can acquire an inward
            # weighted corner. Keep those mitres on their geometrical face.
            override = oct_normal(geometric) if sum(geometric.dot(smooth[lid]) for _, lid in corners) < 0 else None
            material = slots[t.material_index] if slots else 0
            for vid, lid in (reversed(corners) if mirrored else corners):
                normal = override or normals[lid]
                key = (vid, normal, material)
                if key not in lookup:
                    lookup[key] = len(color)
                    pos.extend(quantized[vid]); norm.extend(normal); color.append(material)
                indices.append(lookup[key])
        return {"name": obj.name, "pivot": game_values(evaluated.matrix_world.translation),
                "parent": PARENTS.get(obj.name), "q": quantizer, "p": packed(pos), "n": packed(norm),
                "c": packed(color), "i": packed(indices), "triangles":len(indices)//3}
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
        parts = [build_body(), build_head(), *build_arm(-1), *build_arm(1), *build_leg(-1), *build_leg(1)]
        objects = [part.as_blender_object(materials) for part in parts]
        bpy.context.view_layer.update()
        for child_name, parent_name in PARENTS.items():
            child, parent = bpy.data.objects[child_name], bpy.data.objects[parent_name]
            world = child.matrix_world.copy()
            child.parent = parent
            child.matrix_world = world
        bpy.context.view_layer.update()
        objects = [bpy.data.objects[name] for name in PART_NAMES]
        if args.blend:
            frame_scene()
            bpy.ops.wm.save_as_mainfile(filepath=str((args.output / "jaeger.blend").resolve()), compress=True)
    indices_by_name = {name: index for index, name in enumerate(PALETTE)}
    palette = [material_hex(bpy.data.materials[name]) if name in bpy.data.materials else default
               for name, default in PALETTE.items()]
    depsgraph = bpy.context.evaluated_depsgraph_get()
    parts = [export_part(obj, depsgraph, indices_by_name, palette) for obj in objects]
    finishes = []
    for name in indices_by_name:
        material = bpy.data.materials.get(name)
        shader = next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None) if material and material.node_tree else None
        values = [shader.inputs[label].default_value for label in ("Roughness", "Metallic", "Emission Strength")] if shader else FINISHES.get(name, (None, .52, .45, 0))[1:]
        if shader and max(shader.inputs["Emission Color"].default_value[:3]) <= 0:
            values[2] = 0
        finishes.append([round(float(v),3) for v in values])
    data = {"format": 2, "scale":4096, "palette": palette, "finishes": finishes, "parts": parts}
    output = args.output / "jaeger-mesh.json"
    output.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    triangles = sum(part["triangles"] for part in data["parts"])
    print(f"Wrote {output} ({output.stat().st_size} bytes, {triangles} triangles, Blender {bpy.app.version_string})")


if __name__ == "__main__":
    main()
