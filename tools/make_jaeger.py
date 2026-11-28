"""Build Saltline's breakwater defender using Blender, then export its compact game mesh.

    blender --background --python tools/make_jaeger.py
    blender --background --python tools/make_jaeger.py -- --blend
    blender --background model/jaeger.blend --python tools/make_jaeger.py -- --from-scene

The script also runs with the official bpy wheel. The game frame is right +X,
up +Y, nose +Z. Each exported part's vertices are local to its pivot.
Edit the named rig meshes, the muzzleSocket attachment, and their Principled surface finishes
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
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


# Physical coatings. Values are sRGB base color, roughness, metallic and emission intensity.
FINISHES = {
    "iron": ("#22292c", .67, .62, 0), "gunmetal": ("#454b4b", .46, .72, 0),
    "piston": ("#a3aba9", .26, .88, 0), "deep": ("#304855", .51, .49, 0),
    "blue": ("#546b77", .42, .47, 0), "edge": ("#829299", .39, .59, 0),
    "bone": ("#afa99a", .56, .34, 0), "ivory": ("#cdc7ad", .54, .28, 0),
    "rust": ("#80533b", .67, .44, 0), "orange": ("#ad6437", .49, .31, 0),
    "heat": ("#ff7b32", .32, .24, 2.4), "core": ("#ffc066", .26, .18, 3.2),
    "visor": ("#7ee6df", .24, .20, 2.6), "rubber": ("#262829", .86, .05, 0),
    "brass": ("#93856a", .39, .68, 0), "glass": ("#203d49", .18, .67, 0),
    "blue2": ("#69818d", .47, .44, 0), "soot": ("#333a3c", .77, .39, 0),
}
PALETTE = {name: values[0] for name, values in FINISHES.items()}
PARENTS = {"elbowL": "armL", "elbowR": "armR", "kneeL": "legL", "kneeR": "legR", "handL": "elbowL",
           "footL": "kneeL", "footR": "kneeR"}
PART_NAMES = ("body", "head", "armL", "armR", "legL", "legR", *PARENTS)
ROOT = Path(__file__).resolve().parents[1]
MUZZLE = (1.58, 2.757*1.05, 1.655)


def linear(value):
    value = value / 255
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def add_shop_finish(material, shader, name, rgb, roughness):
    """Broken edge enamel and fine tooling grain, in object space and real model units."""
    if name in {"heat", "core", "visor", "glass"}:
        return
    tree = material.node_tree
    link = tree.links.new
    def node(kind, label, x, y):
        item = tree.nodes.new(kind)
        item.label = label
        item.location = (x, y)
        return item

    shader.location = (400, 40)
    tree.nodes.get("Material Output").location = (740, 40)
    texture = node("ShaderNodeTexCoord", "Machining coordinates", -1250, 40)
    # A separately articulated casting keeps the grain coordinates of the
    # assembly it was machined in. Other parts have a zero offset.
    offset = node("ShaderNodeAttribute", "Original casting origin", -1480, -235)
    offset.attribute_name = "casting_grain_offset"
    coords = node("ShaderNodeVectorMath", "Casting coordinates", -1160, -95)
    coords.operation = "ADD"
    link(texture.outputs["Object"], coords.inputs[0])
    link(offset.outputs["Vector"], coords.inputs[1])
    stain = node("ShaderNodeTexNoise", "Oxide and workshop residue", -1000, 270)
    stain.inputs["Scale"].default_value = 5.2
    stain.inputs["Detail"].default_value = 3.5
    link(coords.outputs[0], stain.inputs["Vector"])
    mottling = node("ShaderNodeValToRGB", "Uneven service finish", -730, 275)
    low, high = mottling.color_ramp.elements
    low.position, high.position = .24, .76
    low.color = (*[v * (.47 if name in {"iron","gunmetal","soot"} else .76) for v in rgb], 1)
    high.color = (*[min(1, v * 1.15) for v in rgb], 1)
    link(stain.outputs["Fac"], mottling.inputs["Fac"])
    link(mottling.outputs["Color"], shader.inputs["Base Color"])

    grain = node("ShaderNodeTexNoise", "Cast stipple / brushed grain", -750, -190)
    grain.inputs["Scale"].default_value = 155
    grain.inputs["Detail"].default_value = 2.6
    grain.inputs["Roughness"].default_value = .66
    if name == "piston":
        stretch = node("ShaderNodeVectorMath", "Polished shaft striations", -1000, -180)
        stretch.operation = "MULTIPLY"
        stretch.inputs[1].default_value = (1.4, 1.4, .11)
        link(coords.outputs[0], stretch.inputs[0])
        link(stretch.outputs[0], grain.inputs["Vector"])
    else:
        link(coords.outputs[0], grain.inputs["Vector"])
    bump = node("ShaderNodeBump", "Submillimetre casting relief", -135, -215)
    bump.inputs["Strength"].default_value = .20 if name != "piston" else .13
    bump.inputs["Distance"].default_value = .0024
    link(grain.outputs["Fac"], bump.inputs["Height"])
    link(bump.outputs["Normal"], shader.inputs["Normal"])
    rough = node("ShaderNodeMapRange", "Oil / dry-surface roughness", -150, 0)
    rough.inputs["From Min"].default_value = .28
    rough.inputs["From Max"].default_value = .74
    rough.inputs["To Min"].default_value = max(.16, roughness - .14)
    rough.inputs["To Max"].default_value = min(.94, roughness + .20)
    link(stain.outputs["Fac"], rough.inputs["Value"])
    link(rough.outputs["Result"], shader.inputs["Roughness"])

    if name in {"deep", "blue", "blue2", "bone", "ivory", "orange"}:
        geometry = node("ShaderNodeNewGeometry", "Exposed convex edges", -1000, 640)
        edge = node("ShaderNodeMapRange", "Handling wear", -730, 640)
        edge.inputs["From Min"].default_value, edge.inputs["From Max"].default_value = .53, .68
        link(geometry.outputs["Pointiness"], edge.inputs["Value"])
        chip = node("ShaderNodeMapRange", "Interrupt edge with chips", -480, 485)
        chip.inputs["From Min"].default_value, chip.inputs["From Max"].default_value = .49, .64
        chip.inputs["To Max"].default_value = .57
        link(grain.outputs["Fac"], chip.inputs["Value"])
        mask = node("ShaderNodeMath", "Scuffed corners", -255, 560)
        mask.operation = "MULTIPLY"
        link(edge.outputs["Result"], mask.inputs[0])
        link(chip.outputs["Result"], mask.inputs[1])
        exposed = node("ShaderNodeMixRGB", "Exposed undercoat", 45, 305)
        exposed.inputs[2].default_value = (.20, .195, .17, 1)
        link(mask.outputs[0], exposed.inputs[0])
        link(mottling.outputs["Color"], exposed.inputs[1])
        link(exposed.outputs[0], shader.inputs["Base Color"])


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
        add_shop_finish(material, shader, name, rgb, roughness=FINISHES[name][1])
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
    # Barrel, detachable gland nut, dark wiper and polished rod. The abrupt
    # step at the wiper leaves a readable annular gap even when seen side-on.
    spindle(part, start, end,
            [(0,r*.78),(.065,r),(.12,r),(.145,r*.93),(.49,r*.93),(.51,r*1.03),
             (.575,r*1.03),(.59,r*.75),(.615,r*.75),(.615,r*.53),(.67,r*.53),(1,r*.53)],
            ["iron","gunmetal","brass","gunmetal","iron","edge","gunmetal","rubber","iron","soot","piston"],
            sides=12)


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


def cast(part, s, outline, depth, crown, finish='blue', edge='gunmetal'):
    """Forged three-dimensional panel; the crest is positioned independently of its outline."""
    rim=[(x*s,y,z) for x,y,z in outline]
    center=Vector((crown[0]*s,crown[1],crown[2]))
    n=len(rim)
    collar=[(x,y,z-depth) for x,y,z in rim]
    upper=[tuple(Vector(p)*.96+center*.04) for p in rim]
    # A cast surface turns gently through the shoulder before reaching the central ridge.
    curved = []
    for fraction in (.29,.63,.84):
        ring=[]
        for x,y,z in upper:
            dz=(center.z-z) * (1-(1-fraction)**1.35)
            ring.append((x+(center.x-x)*fraction,y+(center.y-y)*fraction,z+dz))
        curved.append(ring)
    mid=[(x,y,z-.018) for x,y,z in rim]
    base=len(part.vertices)
    part.bevel=.65
    part.shell([collar,mid,upper,*curved],[[edge]*n]+[[finish]*n for _ in range(4)],[edge,finish])
    part.bevel=0
    part.faces.pop();part.colors.pop()
    apex=len(part.vertices);part.vertices.append(tuple(center));part.bevels.append(.20)
    for i in range(n):
        part.faces.append((base+5*n+i,base+5*n+(i+1)%n,apex));part.colors.append(finish)


def arch(part, s, path, width, height, finish):
    """Sagittal rails and blades with a rolled hexagonal cross section."""
    rings=[]
    for x,y,z,m in path:
        rings.append([(s*(x+w*width*m),y+h*height*m,z)
                      for w,h in [(-1,-.50),(-.60,-1),(.62,-1),(1,-.48),(1,.49),(.53,1),(-.58,1),(-1,.50)]])
    part.bevel=.55
    part.shell(rings,[[finish]*8 for _ in range(len(rings)-1)],['gunmetal',finish]);part.bevel=0


def thigh_joint(part, x, y, z, width, radius):
    # The joint's outside terminates in an inset faceted axle, not a circular armor cover.
    spindle(part,(x-width/2,y,z),(x+width/2,y,z),[(0,radius*.42),(.05,radius*.75),(.12,radius),(.20,radius),(.26,radius*.79),(.70,radius*.79),(.78,radius),(.88,radius),(.96,radius*.65),(1,radius*.46)],
            ['iron','gunmetal','gunmetal','deep','iron','gunmetal','gunmetal','deep','iron'],sides=16,cap='gunmetal')


class Skin:
    """Lay pressings, embedded vents and markings on the actual curved casting."""

    def __init__(self, part):
        self.part=part
        self.tree=BVHTree.FromPolygons(part.vertices,part.faces)

    def depth(self, x, y):
        hit=self.tree.ray_cast(Vector((x,y,3.4)),Vector((0,0,-1)),5)
        return hit[0].z if hit[0] else None

    def panel(self, outline, finish, *, gap=.010, lift=.015, seam='iron'):
        cx=sum(x for x,y in outline)/len(outline);cy=sum(y for x,y in outline)/len(outline)
        # Sample long plate edges to follow curvature; each radial fan face is independent.
        points=[]
        for (x,y),(xx,yy) in zip(outline,outline[1:]+outline[:1]):
            count=max(1,int(((xx-x)**2+(yy-y)**2)**.5/.088))
            points.extend([(x+(xx-x)*j/count,y+(yy-y)*j/count) for j in range(count)])
        skin=[];face=[]
        for x,y in points:
            z=self.depth(x,y);dx,dy=cx-x,cy-y;length=max(.001,(dx*dx+dy*dy)**.5)
            xx=x+dx*gap/length; yy=y+dy*gap/length; zz=self.depth(xx,yy)
            if z is None or zz is None: return
            skin.append((x,y,z+.004));face.append((xx,yy,zz+lift))
        zc=self.depth(cx,cy)
        if zc is None: return
        lower=[(x,y,z-.012) for x,y,z in skin];n=len(skin);start=len(self.part.vertices)
        self.part.shell([lower,skin,face],[[seam]*n,[seam]*n],[seam,finish]);self.part.faces.pop();self.part.colors.pop()
        apex=len(self.part.vertices);self.part.vertices.append((cx,cy,zc+lift+.002));self.part.bevels.append(0)
        for i in range(n):
            self.part.faces.append((start+2*n+i,start+2*n+(i+1)%n,apex));self.part.colors.append(finish)

    def ribbon(self, path, width, finish, *, lift=.013):
        points=[]
        for (x,y),(xx,yy) in zip(path,path[1:]):
            dx,dy=xx-x,yy-y;length=(dx*dx+dy*dy)**.5
            count=max(1,int(length/.024));nx,ny=-dy/length*width*.5,dx/length*width*.5
            for i in range(count+1):
                if points and i==0: continue
                u,v=x+dx*i/count,y+dy*i/count
                up,down=self.depth(u+nx,v+ny),self.depth(u-nx,v-ny)
                if up is None or down is None: return
                points.append([(u+nx,v+ny,up+lift-.003),(u-nx,v-ny,down+lift-.003),
                               (u-nx,v-ny,down+lift),(u+nx,v+ny,up+lift)])
        self.part.shell(points,[[finish]*4 for _ in range(len(points)-1)],[finish,finish])


def service_hatch(skin, outline, finish):
    """Seat a removable curved lid below a raised rim, with a continuous drain channel."""
    cx = sum(x for x, _ in outline) / len(outline)
    cy = sum(y for _, y in outline) / len(outline)
    contour = []
    for (x,y), (u,v) in zip(outline, outline[1:] + outline[:1]):
        count = max(1, int(((u-x)**2 + (v-y)**2)**.5 / .065))
        contour.extend((x+(u-x)*i/count, y+(v-y)*i/count) for i in range(count))
    rings = []
    for scale, level in [(1,-.005),(1,.015),(.961,.043),(.872,.043),(.857,.009),(.781,.009),(.760,.029)]:
        ring = []
        for x,y in contour:
            px, py = cx + (x-cx)*scale, cy + (y-cy)*scale
            z = skin.depth(px,py)
            if z is None:
                return
            ring.append((px,py,z+level))
        rings.append(ring)
    part = skin.part
    top = len(part.vertices) + len(contour)*(len(rings)-1)
    part.shell(rings, [[color]*len(contour) for color in ("iron","gunmetal","deep","gunmetal","rubber","edge")],
               ["iron",finish])
    part.faces.pop()
    part.colors.pop()
    apex = len(part.vertices)
    part.vertices.append((cx, cy, skin.depth(cx,cy)+.030))
    part.bevels.append(0)
    for i in range(len(contour)):
        part.faces.append((top+i, top+(i+1)%len(contour), apex))
        part.colors.append(finish)


def lid_hinge(skin, a, b):
    """Two ears and a middle knuckle ride on one visible retaining pin."""
    za, zb = skin.depth(*a), skin.depth(*b)
    if za is None or zb is None:
        return
    start = Vector((*a, za+.038))
    end = Vector((*b, zb+.038))
    rod(skin.part,start,end,.019,"piston",sides=8)
    for first,last in [(.05,.29),(.34,.66),(.71,.95)]:
        p,q=start.lerp(end,first),start.lerp(end,last)
        spindle(skin.part,p,q,[(0,.025),(.13,.029),(.87,.029),(1,.025)],
                ["iron","gunmetal","edge"],sides=10)


def cartridge(part, center, axis, radius, depth, bolt_count=0):
    """Blind bearing cartridge with a rubber lip, inner race and recessed hex drive."""
    center, axis = Vector(center), Vector(axis).normalized()
    end = center + axis*depth
    spindle(part,center,end,
            [(0,radius*.90),(.12,radius),(.43,radius),(.52,radius*.96),(.52,radius*.79),
             (.73,radius*.79),(.81,radius*.73),(.81,radius*.64),(.59,radius*.62),
             (.59,radius*.48),(.82,radius*.47),(.92,radius*.41)],
            ["iron","gunmetal","deep","gunmetal","piston",
             "gunmetal","edge","rubber","rubber","gunmetal","piston"],sides=20,cap="gunmetal")
    spindle(part,center+depth*.89*axis,end,
            [(0,radius*.32),(.69,radius*.32),(.95,radius*.28),(.95,radius*.19),(.55,radius*.16)],
            ["iron","gunmetal","piston","iron"],sides=6,cap="iron")
    if bolt_count:
        u=axis.orthogonal().normalized()
        v=axis.cross(u)
        for i in range(bolt_count):
            theta=(i+.5)*2*pi/bolt_count
            base=center + (u*cos(theta)+v*sin(theta))*(radius*.89) + axis*(depth*.51)
            spindle(part,base,base+axis*depth*.11,[(0,radius*.083),(.62,radius*.084),(1,radius*.065)],
                    ["iron","piston"],sides=6,cap="gunmetal")


def service_coupler(part, start, end, r):
    spindle(part,start,end,[(0,r*.78),(.10,r),(.39,r),(.44,r*.72),(.61,r*.72),
                            (.66,r*.89),(.86,r*.89),(1,r*.63)],
            ["iron","brass","gunmetal","soot","gunmetal","gunmetal","iron"],sides=8)


def hull_facets(part):
    p=Skin(part)
    front=[[(.126,3.826),(.331,3.968),(.631,3.959),(.490,3.834),(.253,3.700),(.160,3.728)],
           [(.325,3.705),(.618,3.857),(.862,3.884),(.820,3.770),(.630,3.630),(.425,3.559)],
           [(.178,3.640),(.294,3.703),(.369,3.598),(.339,3.485),(.220,3.390),(.162,3.403)],
           [(.407,3.531),(.665,3.677),(.723,3.663),(.644,3.552),(.459,3.432),(.371,3.428)]]
    for s in (-1,1):
        for index,(outline,finish) in enumerate(zip(front,['deep','blue2','blue','gunmetal'])):
            if index == 1:
                service_hatch(p,mirrored(outline,s),'blue2')
            else:
                p.panel(mirrored(outline,s),finish,gap=.011,lift=.038)
        # Deep asymmetric clavicular intakes, and real metal vanes standing proud of their recesses.
        duct=[(.302,3.848),(.437,3.925),(.534,3.933),(.429,3.846),(.321,3.787)]
        p.panel(mirrored(duct,s),'iron',gap=.012,lift=.058)
        for i in range(4):
            x=.350+i*.034; y=3.831+i*.023
            p.ribbon(mirrored([(x-.009,y-.003),(x+.018,y+.030)],s),.010,'edge',lift=.068)
        lid_hinge(p,(s*.403,3.677),(s*.541,3.753))
        latch=[(.674,3.776),(.710,3.803),(.740,3.791),(.708,3.761),(.680,3.752)]
        p.panel(mirrored(latch,s),'gunmetal',lift=.050,gap=.004)
        p.ribbon(mirrored([(.684,3.770),(.715,3.791)],s),.012,'ivory',lift=.058)
    # Nested spine around the deep core. Each of the two rails is a continuous piece.
    for s in (-1,1):
        p.ribbon(mirrored([(.106,3.755),(.126,3.575),(.107,3.429),(.057,3.358)],s),.014,'gunmetal',lift=.019)


def broaden(part, x0, x1, y0, y1, width, depth):
    verts=[]
    for x,y,z in part.vertices:
        t=max(0,min(1,(y-y0)/(y1-y0))); center=x0+(x1-x0)*t
        verts.append((center+(x-center)*width,y,z*depth))
    part.vertices=verts


def armored_midsection(body):
    for s in (-1,1):
        cast(body,s,[(.094,3.132,.269),(.265,3.205,.290),(.437,3.133,.176),(.405,2.978,.169),
                     (.303,2.825,.247),(.161,2.833,.321)],.117,(.264,3.005,.379),'deep','iron')
        cast(body,s,[(.081,2.839,.261),(.255,2.901,.278),(.339,2.857,.189),(.313,2.669,.184),
                     (.173,2.595,.255),(.090,2.649,.288)],.097,(.197,2.747,.351),'blue','gunmetal')
        cast(body,s,[(.235,2.491,.187),(.366,2.697,.160),(.441,2.754,.067),(.463,2.578,.043),
                     (.377,2.434,.149)],.096,(.347,2.556,.239),'gunmetal','iron')
    hull_facets(body)


def limb_shells(upper,lower,s,leg=False):
    if leg:
        cast(upper,s,[(.296,2.207,.099),(.433,2.282,.097),(.493,2.092,.261),(.474,1.959,.245),
                      (.402,1.748,.148),(.312,1.829,.035)],.15,(.384,2.059,.269),'deep','gunmetal')
        cast(upper,s,[(.497,2.229,-.136),(.679,2.179,-.099),(.732,1.968,-.101),
                      (.674,1.658,-.098),(.567,1.583,-.083),(.480,1.950,-.129)],.184,(.618,1.98,-.054),'gunmetal','iron')
        # Long teardrop thigh fairing with a dark channel between its two cast lips.
        skin=Skin(upper)
        skin.panel(mirrored([(.417,2.156),(.533,2.220),(.640,2.130),(.665,2.055),
                             (.551,1.902),(.463,1.867),(.391,2.031)],s),'blue',lift=.034)
        skin.panel(mirrored([(.482,1.813),(.589,1.923),(.627,1.926),(.609,1.760),(.526,1.566)],s),
                   'deep',lift=.035)
        skin.ribbon(mirrored([(.461,2.156),(.537,2.176),(.600,2.144)],s),.030,'bone',lift=.045)
        skin=Skin(lower)
        skin.panel(mirrored([(.538,1.051),(.608,1.097),(.726,.947),(.709,.837),(.623,.698),(.573,.797)],s),
                   'blue2',lift=.032)
        skin.ribbon(mirrored([(.578,1.046),(.621,1.057),(.660,1.000)],s),.022,'bone' if s<0 else 'edge',lift=.046)
        # Broad angled external bearing guard hides the service axle head in side view.
        cast(lower,s,[(.695,1.422,.183),(.775,1.382,.078),(.800,1.263,.043),(.758,1.175,.113),
                      (.717,1.239,.236)],.141,(.777,1.302,.237),'deep','gunmetal')
        broaden(upper,s*.619,s*.415,1.285,2.276,1.42,1.13)
        broaden(lower,s*.705,s*.619,.29,1.285,1.20,1.08)
    else:
        cast(upper,s,[(1.031,3.634,-.015),(1.188,3.695,.055),(1.335,3.535,.092),
                      (1.395,3.352,.057),(1.305,3.140,.126),(1.197,3.033,.143),
                      (1.130,3.165,.147)],.176,(1.195,3.391,.270),'blue','deep')
        cast(upper,s,[(1.201,3.615,-.166),(1.370,3.637,-.135),(1.443,3.365,-.098),
                      (1.370,3.091,-.063),(1.295,3.166,-.077)],.170,(1.351,3.412,-.017),'gunmetal','iron')
        # Only the hanging upper arm is thickened; the shoulder remains swept.
        upper.vertices=[(s*1.237+(x-s*1.237)*(1+.43*max(0,min(1,(3.661-y)/.11))),y,z)
                        for x,y,z in upper.vertices]
        if s<0:
            skin=Skin(lower)
            skin.panel(mirrored([(1.255,2.678),(1.393,2.788),(1.471,2.711),(1.440,2.560),
                                 (1.322,2.448),(1.256,2.498)],s),'deep',lift=.035)
            skin.ribbon(mirrored([(1.359,2.716),(1.416,2.744),(1.440,2.710)],s),.026,'ivory',lift=.045)


def cockpit_window(head):
    # Three pitched panes share an opening. Each opening has a projecting metal
    # surround, a recessed glazing seal and an inset glass face.
    stations = [(-.185, .386, 4.165, 4.206), (-.071, .459, 4.105, 4.174),
                (.071, .459, 4.105, 4.174), (.185, .386, 4.165, 4.206)]
    for left, right in zip(stations, stations[1:]):
        lx, lz, lb, lt = left
        rx, rz, rb, rt = right
        corners = list(map(Vector, [(lx, lb, lz), (rx, rb, rz),
                                    (rx, rt, rz-.009), (lx, lt, lz-.009)]))
        def surface(u, v):
            return corners[0].lerp(corners[1],u).lerp(corners[3].lerp(corners[2],u),v)
        rim = [surface(u,v) for u,v in [(.036,0),(.964,0),(1,.12),(1,.88),
                                         (.964,1),(.036,1),(0,.88),(0,.12)]]
        center = sum(rim, Vector()) / len(rim)
        rings = []
        for width, height, depth in [(1, 1, -.032), (1, 1, .011), (.975, .91, .017),
                                     (.945, .83, .017), (.945, .83, .004), (.925, .77, .002)]:
            rings.append([(center.x + (p.x-center.x)*width, center.y + (p.y-center.y)*height,
                           center.z + (p.z-center.z)*width + depth) for p in rim])
        head.shell(rings, [band(m, 8) for m in ['iron','deep','gunmetal','rubber','glass']],
                   ['iron','glass'])
        # A low instrument reflection inside the glass follows its folded plane.
        bar = []
        for u, v in [(.09,.16),(.91,.16),(.875,.235),(.115,.235)]:
            bar.append(tuple(surface(u,v) + Vector((0,0,.009))))
        head.shell([[(x,y,z-.004) for x,y,z in bar], bar], [band('brass',4)], ['iron','heat'])


def surface_tag(skin, x, y, h, text):
    lines=[((.09,1),(.62,1)),((.69,.92),(.69,.58)),((.69,.43),(.69,.085)),((.61,0),(.09,0)),
           ((0,.086),(0,.43)),((0,.58),(0,.92)),((.073,.50),(.609,.50))]
    for char in text:
        for seg in {'0':[0,1,2,3,4,5],'4':[1,2,5,6],'7':[0,1,2]}[char]:
            a,b=lines[seg];skin.ribbon([(x+a[0]*h,y+a[1]*h),(x+b[0]*h,y+b[1]*h)],.008,'bone',lift=.070)
        x+=h*.93


def studs(skin, coordinates, radius=.016, lift=.048):
    for x,y in coordinates:
        z=skin.depth(x,y)
        if z is not None: fastener(skin.part,x,y,z+lift,radius)


def louvers(skin, sign, x, y, width, n, spacing, slope=.18):
    height=n*spacing
    outline=[(x,y+.018),(x+width-.020,y+width*slope),(x+width,y+width*slope+.026),
             (x+width-.014,y+height+width*slope),(x+.014,y+height)]
    skin.panel(mirrored(outline,sign),'iron',gap=.009,lift=.048)
    for i in range(n):
        yy=y+.024+i*spacing
        skin.ribbon(mirrored([(x+.014,yy),(x+width-.022,yy+width*slope)],sign),.011,'gunmetal',lift=.064)


def shoulder_hardware(part,s):
    skin=Skin(part)
    louvers(skin,s,1.176,3.669,.212,4,.038)
    studs(skin,mirrored([(.979,3.902),(1.445,3.927),(1.537,3.710),(1.514,4.059)],s),.018,.024)
    if s<0: surface_tag(skin,-1.286,4.008,.076,'04')
    for i in range(2):
        x=s*(1.346+i*.071)
        conduit(part,(x,3.630,-.168),(x+s*.104,3.517,-.279),(x+s*.116,3.252,-.258),
                (x+s*.018,3.115,-.154),.026,'rubber')
    cast(part,s,[(1.028,3.602,-.152),(1.187,3.666,-.207),(1.277,3.552,-.224),
                 (1.263,3.385,-.217),(1.126,3.324,-.166),(1.061,3.479,-.131)],.104,
         (1.162,3.501,-.105),'deep','iron')
    for i in range(3):
        y=3.262+i*.078
        plate(part,mirrored([(1.126,y),(1.310,y+.055),(1.335,y+.078),(1.142,y+.033)],s),
              (.112,.179,.191),['iron','gunmetal','gunmetal'])


def trunk_hardware(part):
    skin=Skin(part)
    for s in (-1,1):
        studs(skin,mirrored([(.229,3.816),(.725,3.807),(.627,3.637),(.256,3.479),(.198,2.411),(.564,2.378)],s),.014,.042)
        skin.ribbon(mirrored([(.420,3.913),(.630,3.943),(.758,3.906)],s),.019,'gunmetal',lift=.057)
        # Armored neck shroud envelops the helmet's lower/rear sides.
        cast(part,s,[(.189,3.984,.165),(.211,4.085,-.110),(.320,4.158,-.258),
                     (.432,4.118,-.283),(.416,4.008,-.027),(.306,3.936,.133)],.14,
             (.304,4.044,.067),'deep','iron')
        # Paired rear armor doors straddle the exposed spine and rear waist cable trunk.
        for j in range(3):
            y=3.010+j*.218
            plate(part,mirrored([(.080,y+.041),(.284,y+.011),(.369,y+.091),(.355,y+.235),
                                 (.154,y+.255),(.073,y+.169)],s),(-.406,-.529,-.553),['iron','gunmetal','blue'])
        for i in range(3):
            x=.348+i*.051
            conduit(part,(s*x,3.862,-.368),(s*(x+.093),3.619,-.609),(s*(x-.052),2.858,-.542),
                    (s*(x-.169),2.468,-.234),.020,'rubber')
        for j in range(2):
            x=.132+j*.092
            piston(part,(s*x,2.338,-.191),(s*(x+.066),3.011,-.187),.061-j*.007)
    # Central rear armor and horizontal engine-bracing clevis.
    armor(part,[(2.398,0,-.139,.165,.135),(2.537,0,-.205,.178,.133),
                (2.845,0,-.202,.162,.148),(3.102,0,-.204,.232,.190)],['gunmetal','deep','iron'])
    for z,yy in [(-.350,2.596),(-.348,2.740)]:
        plate(part,[(-.095,yy),(.087,yy),(.096,yy+.072),(-.096,yy+.072)],(z+.026,z-.004,z-.020),['iron','gunmetal','gunmetal'])
    for i in range(5):
        y=2.736+i*.044
        rod(part,(-.065,y,.392),(.066,y+.006,.394),.008,'gunmetal')


def limb_hardware(upper,lower,s):
    skin=Skin(upper)
    for x,y in [(.427,2.114),(.644,2.071),(.528,1.802)]:studs(skin,[(s*x,y)],.015,.035)
    louvers(skin,s,.515,1.957,.111,3,.035,.15)
    skin=Skin(lower)
    studs(skin,mirrored([(.530,1.322),(.698,1.311),(.566,1.003),(.700,.901),(.635,.505)],s),.016,.031)
    for x,y in [(.56,1.284),(.62,1.312)]:skin.ribbon(mirrored([(x,y),(x+.037,y+.026)],s),.012,'bone',lift=.034)
    # Mechanical Achilles assembly, anchored to a deep heel cup.
    for i in range(2):
        dx=(-.095,.095)[i]
        piston(lower,(s*(.710+dx),.166,-.292),(s*(.676+dx),.792,-.203),.057)
    cleat_start=len(lower.vertices)
    for k in range(3):
        z=-.230+k*.117
        arch(lower,s,[(.71,.075,z,1),(.71,.078,z+.043,1)],.228,.038,'gunmetal')
    return range(cleat_start,len(lower.vertices))


def load_cradle(body):
    # The yaw bearing, lumbar drive housing and thoracic box form one continuous
    # load path. Keep open space outside the body's flanks, not inside the spine.
    armor(body,[(2.242,0,-.077,.423,.221),(2.338,0,-.057,.466,.264),
                (2.472,0,-.045,.429,.273),(2.605,0,-.058,.391,.278),
                (2.765,0,-.078,.416,.294),(3.001,0,-.099,.488,.324),
                (3.203,0,-.101,.558,.335),(3.341,0,-.119,.576,.322)],
          ['gunmetal','deep','iron','gunmetal','deep','blue','gunmetal'])
    armor(body,[(2.266,0,-.181,.374,.168),(2.366,0,-.234,.373,.172),
                (2.594,0,-.252,.297,.186),(2.906,0,-.273,.329,.205),
                (3.156,0,-.249,.339,.222)],['gunmetal','deep','gunmetal','deep'])
    for sign in (-1,1):
        # Large oblique side shields tie the inferolateral rib to the pelvic ring.
        cast(body,sign,[(.291,3.101,.222),(.475,3.225,.214),(.647,3.327,.093),
                        (.632,3.098,.041),(.566,2.833,.066),(.397,2.646,.173),(.299,2.695,.236)],
             .258,(.464,2.982,.342),'deep','gunmetal')
        cast(body,sign,[(.331,2.703,.192),(.573,2.902,.074),(.561,2.717,.038),(.498,2.498,.061),
                        (.419,2.406,.136),(.325,2.432,.207)],.202,(.438,2.614,.263),'blue','iron')
        # Short service slots in the broad flank cover, set on one directional axis.
        skin=Skin(body)
        for k in range(3):
            x=.413+k*.031;y=2.893+k*.037
            skin.ribbon(mirrored([(x,y),(x+.078,y+.083)],sign),.011,'iron',lift=.011)
        piston(body,(sign*.252,2.447,-.379),(sign*.329,3.066,-.418),.068)
        for j in range(3):
            y=2.625+j*.147
            plate(body,mirrored([(.056,y),(.237,y+.016),(.252,y+.089),(.216,y+.113),
                                 (.065,y+.100)],sign),(-.380,-.457,-.486),['iron','gunmetal','deep'])


def bearing_cover(part,s,x,y,z):
    # This stamped irregular plate sits on the external plane of the knee, over its axle.
    profile=[(.128,.047),(.101,.151),(-.006,.177),(-.135,.098),(-.149,-.021),
             (-.061,-.133),(.068,-.134),(.161,-.059)]
    rings=[]
    for xx,fac in [(x-.049,.96),(x,.99),(x+.014,.94)]:
        rings.append([(s*xx,y+dy*fac,z+dz*fac) for dy,dz in profile])
    part.bevel=.57;part.shell(rings,[['iron']*8,['gunmetal']*8],['gunmetal','deep']);part.bevel=0
    for dx,dz in [(.084,-.056),(-.073,.099)]:
        spindle(part,(s*(x+.013),y+dx,z+dz),(s*(x+.022),y+dx,z+dz),[(0,.017),(1,.013)],['gunmetal'],sides=6,cap='piston')
    cartridge(part, (s*(x+.012),y,z), (s,0,0), .150, .061, 6)
    cartridge(part, (s*.438,y,z+.03), (-s,0,0), .108, .027)


def trunk_actuators(body):
    """Two inclined load jacks terminate in bearings on the rib cage and pelvic rail."""
    skin=Skin(body)
    for sign in (-1,1):
        x0,y0=sign*.308,2.552
        x1,y1=sign*.535,3.226
        surface0,surface1=skin.depth(x0,y0),skin.depth(x1,y1)
        # Clear the curved abdominal castings along the full stroke. Each foot
        # is then built from that casting out to the actual cylinder centreline.
        clearance=.066
        for i in range(1,12):
            t=i/12
            z=skin.depth(x0+(x1-x0)*t,y0+(y1-y0)*t)
            if z is not None:
                clearance=max(clearance,z-((1-t)*surface0+t*surface1)+.065)
        a=Vector((x0,y0,surface0+clearance))
        b=Vector((x1,y1,surface1+clearance))
        piston(body,a.lerp(b,.07),a.lerp(b,.94),.065)
        for pivot,surface,orient in [(a,surface0,1),(b,surface1,-1)]:
            x,y,z=pivot
            tab=[(x-sign*.079,y-.035*orient),(x-sign*.077,y+.084*orient),
                 (x+sign*.026,y+.139*orient),(x+sign*.090,y+.078*orient),
                 (x+sign*.090,y-.049*orient),(x+sign*.026,y-.094*orient)]
            plate(body,tab,(surface-.018,z-.049,z-.023),["iron","gunmetal","deep"])
            cartridge(body,(x,y,z-.028),(0,0,1),.065,.070)
        # A hose with crimped ferrules returns from the gland to the low manifold.
        hose_root=a.lerp(b,.18)+Vector((sign*.070,0,.005))
        hose_top=a.lerp(b,.56)+Vector((sign*.063,0,.010))
        conduit(body,hose_root,hose_root+Vector((sign*.11,.10,-.04)),
                hose_top+Vector((sign*.070,-.095,-.025)),hose_top,.016,"rubber",2)
        for port in (hose_root,hose_top):
            service_coupler(body,port-Vector((sign*.040,0,0)),port+Vector((sign*.024,0,0)),.028)

    # A removable grate shields the hot spine. The two slim retaining rails
    # enter the adjacent cast jaws and its openings reveal the original core.
    for x in (-.072,.072):
        rod(body,(x,3.464,.470),(x,3.839,.460),.012,"gunmetal")
    for i in range(5):
        y=3.485+i*.075
        rod(body,(-.072,y,.469),(.072,y+.026,.467),.009,"gunmetal",sides=6)

    # Each dorsal cooling cassette has an open dark well behind overlapping
    # blades. Paired edge runners carry it into the original rear nacelles.
    for sign in (-1,1):
        frame=[(.346,3.126),(.408,3.082),(.646,3.110),(.686,3.180),
               (.684,3.626),(.631,3.692),(.400,3.661),(.345,3.590)]
        plate(body,mirrored(frame,sign),(-.530,-.650,-.664),["iron","gunmetal","rubber"])
        for i in range(5):
            y=3.151+i*.093
            blade=[(.378,y+.013),(.637,y+.042),(.651,y+.088),(.392,y+.060)]
            plate(body,mirrored(blade,sign),(-.653,-.681,-.701),["iron","piston","gunmetal"])
        for x,y in [(.377,3.146),(.642,3.594)]:
            fastener(body,sign*x,y,-.667,.021,facing=-1)
    # Separate vertebral slide shoes nest over one narrower rail. The
    # shadow gap remains open at every step instead of becoming a solid box.
    armor(body,[(2.54,0,-.415,.082,.107),(3.10,0,-.470,.114,.099),
                (3.62,0,-.484,.141,.094)],["iron","gunmetal"])
    for i in range(6):
        y=2.58+i*.175
        w=.118+i*.013
        z=-.536-i*.012
        shoe=[(-w,y+.120),(-w*.81,y+.158),(w*.81,y+.158),(w,y+.120),
              (w*.91,y+.054),(.028,y+.011),(-.028,y+.011),(-w*.91,y+.054)]
        plate(body,shoe,(z+.075,z+.018,z-.024),["iron","gunmetal","deep" if i%2 else "blue"])
        fastener(body,0,y+.105,z-.027,.018,facing=-1)


def shin_service(upper,lower,sign):
    thigh=Skin(upper)
    service_hatch(thigh,mirrored([(.423,2.079),(.486,2.184),(.558,2.172),(.635,2.079),
                                  (.582,1.976),(.487,1.937),(.426,2.002)],sign),"blue")
    lid_hinge(thigh,(sign*.444,2.025),(sign*.482,1.982))
    cartridge(upper,(sign*.535,2.258,-.045),(sign,0,0),.108,.088,4)
    skin=Skin(lower)
    service_hatch(skin,mirrored([(.575,.944),(.622,1.042),(.695,.970),(.705,.884),
                                 (.658,.767),(.611,.750),(.579,.838)],sign),"deep")
    # Outboard transfer link on the shin. The trailing hard line feeds a
    # flexible loop with enough bend radius next to the knee pivot.
    a=(sign*.754,.775,.006)
    b=(sign*.842,1.217,.129)
    piston(lower,a,b,.040)
    cartridge(lower,(sign*.753,.776,.006),(sign,0,0),.056,.047)
    rod(lower,(sign*.788,.648,-.018),(sign*.849,1.014,.042),.012,"piston")
    p=(sign*.849,1.014,.042)
    q=(sign*.890,1.242,.105)
    conduit(lower,p,(sign*.915,1.066,-.031),(sign*.925,1.190,.026),q,.014,"rubber")
    service_coupler(lower,(sign*.843,.987,.037),(sign*.854,1.038,.047),.021)


def build_body():
    body=Part('body')
    # Internal load frame deliberately stays behind the forward split cuirass.
    armor(body,[(2.13,0,-.074,.34,.19),(2.29,0,-.078,.52,.267),(2.47,0,-.081,.42,.25),
                (2.62,0,-.045,.262,.186),(2.88,0,-.077,.255,.188),(3.10,0,-.121,.415,.253),
                (3.29,0,-.147,.650,.327),(3.63,0,-.102,.875,.414),(3.84,0,-.123,.832,.370),
                (3.98,0,-.158,.477,.252)],['gunmetal','deep','gunmetal','rubber','iron','deep','iron','gunmetal','deep'])
    # The steep chest wing rises toward the clavicle; a forked bottom exposes the energy well.
    for s in (-1,1):
        cast(body,s,[(.115,3.83,.455),(.334,3.993,.331),(.803,4.004,.151),(1.063,3.842,.093),
                     (.839,3.666,.455),(.541,3.498,.566),(.200,3.275,.562),(.074,3.313,.502)],
             .160,(.452,3.738,.665),'blue2','deep')
        cast(body,s,[(.234,3.458,.559),(.794,3.701,.432),(.847,3.644,.275),(.594,3.378,.424),
                     (.309,3.156,.485),(.23,3.161,.455)],.095,(.438,3.397,.544),'deep','iron')
        cast(body,s,[(.296,3.138,.444),(.682,3.425,.332),(.741,3.477,.229),(.609,3.208,.263),
                     (.361,2.964,.360),(.281,3.012,.374)],.080,(.438,3.199,.443),'blue','gunmetal')
        # External shoulder spars leave daylight between the pauldron and pilot yoke.
        arch(body,s,[(.346,4.006,-.460,1.0),(.491,4.039,-.235,1.18),(.798,4.011,-.019,1.07),
                     (1.077,3.797,.145,.92)],.108,.088,'gunmetal')
        for i in range(2):
            x=.29+i*.09
            piston(body,(s*x,2.411,-.006),(s*(x+.238),3.195,-.023),.063-i*.008)
            conduit(body,(s*(x-.06),2.437,.067),(s*(x-.052),2.654,.224),
                    (s*(x+.024),2.889,.283),(s*(x+.139),3.108,.186),.030-i*.004)
        cast(body,s,[(.081,2.459,.297),(.336,2.519,.191),(.637,2.419,.096),(.662,2.302,.082),
                     (.489,2.160,.185),(.190,2.299,.334)],.115,(.389,2.374,.364),'blue','iron')
        cast(body,s,[(.097,2.390,.313),(.240,2.308,.355),(.275,2.125,.273),(.085,2.018,.111),
                     (.052,2.207,.295)],.108,(.145,2.260,.390),'deep','gunmetal')
        # The vented nacelles on the back ascend behind the shoulders, with a sawtooth trailing edge.
        armor(body,[(2.990,s*.478,-.331,.161,.129),(3.11,s*.497,-.412,.209,.179),
                    (3.61,s*.543,-.439,.219,.201),(3.86,s*.597,-.411,.170,.183),
                    (4.11,s*.688,-.482,.107,.116)],['iron','deep','blue','gunmetal'])
        for i in range(6):
            y=3.116+i*.093
            plate(body,mirrored([(.338,y+.030),(.652,y+.076),(.673,y+.102),(.387,y+.070)],s),
                  (-.534,-.615,-.644),['iron','piston','gunmetal'])
        conduit(body,(s*.221,3.791,-.426),(s*.302,3.48,-.647),(s*.240,2.91,-.578),
                (s*.137,2.467,-.252),.038,'rubber',3)
    # Layered vertical energy channel. The luminous spine is intentionally recessed within open metal jaws.
    plate(body,[(-.095,3.912),(0,3.986),(.095,3.912),(.132,3.445),(.028,3.259),(-.028,3.259),(-.132,3.445)],
          (.263,.399,.428),['iron','gunmetal','rubber'])
    for s in (-1,1):
        cast(body,s,[(.025,3.899,.427),(.071,3.866,.442),(.083,3.583,.455),(.036,3.389,.447),
                     (.017,3.421,.442),(.041,3.633,.439)],.019,(.051,3.663,.462),'rust','gunmetal')
        for k in range(5):
            y=3.462+.076*k; x=.022+(.012 if 1<=k<=3 else .002)
            plate(body,mirrored([(x-.009,y),(x+.010,y+.012),(x+.014,y+.062),(x-.005,y+.049)],s),
                  (.426,.438,.442),['rust','heat','heat'])
    # The belly suspension is a telescopic three-rail coupling seated in the pelvis.
    armor(body,[(2.275,0,.109,.137,.116),(2.435,0,.147,.165,.118),(2.583,0,.163,.180,.125),
                (2.78,0,.142,.156,.118),(3.069,0,.158,.20,.153)],['gunmetal','deep','gunmetal','iron'])
    for sign in (-1,1):
        piston(body,(sign*.092,2.273,.263),(sign*.124,3.016,.303),.044)
    cast(body,1,[(-.153,3.090,.302),(.141,3.093,.302),(.170,3.014,.303),(.138,2.833,.305),
                 (.086,2.758,.318),(-.116,2.776,.323),(-.173,2.938,.311)],.085,(.003,2.947,.381),'gunmetal','iron')
    cast(body,1,[(-.119,2.781,.272),(.101,2.768,.276),(.128,2.713,.291),(.113,2.459,.302),
                 (.072,2.418,.300),(-.109,2.439,.296),(-.132,2.640,.291)],.071,(.007,2.597,.353),'deep','gunmetal')
    armored_midsection(body)
    spindle(body,(0,3.825,-.010),(0,4.077,.084),[(0,.155),(.18,.176),(.32,.147),(.79,.147),(1,.13)],
            ['gunmetal','piston','iron','gunmetal'])
    load_cradle(body)
    trunk_hardware(body)
    trunk_actuators(body)
    return body


def build_head():
    head=Part('head',(0,3.979,.095))
    # The pressure shell stops behind the glazing. Independent crown leaves
    # roll into the temple bearings and the lower jaws guard the neck seal.
    cross = [(-.64,1),(.64,1),(1,.28),(.94,-.55),(.57,-1),(-.57,-1),(-.94,-.55),(-1,.28)]
    rings = [[(x*rx,cy+y*ry,z) for x,y in cross] for z,cy,rx,ry in [
        (-.259,4.156,.098,.053),(-.166,4.164,.170,.086),(.004,4.177,.199,.092),
        (.161,4.170,.202,.084),(.295,4.148,.178,.063),(.385,4.143,.112,.035)]]
    head.bevel = .37
    head.shell(rings,[band(m,8) for m in ['gunmetal','deep','deep','iron','soot']],['deep','iron'])
    head.bevel = 0
    spindle(head,(0,4.013,.115),(0,4.121,.126),
            [(0,.106),(.16,.132),(.23,.132),(.30,.109),(.45,.117),(.52,.111),
             (.66,.124),(.73,.115),(1,.111)],
            ['iron','gunmetal','rubber','rubber','iron','rubber','iron','rubber'],sides=14)
    cockpit_window(head)
    for sign in (-1,1):
        crown = []
        for z, width, top, side in [(-.244,.112,4.228,4.142),(-.151,.184,4.262,4.159),
                                    (-.020,.213,4.280,4.157),(.128,.218,4.282,4.150),
                                    (.251,.202,4.255,4.169),(.377,.143,4.220,4.184),
                                    (.426,.078,4.203,4.176)]:
            crown.append([(sign*x,y,z) for x,y in [(.006,top-.009),(.028,top),(width*.55,top-.002),
                          (width*.80,top-.019),(width,side+.019),(width*.98,side),
                          (width*.75,side-.010),(.006,side+.012)]])
        head.bevel = .40
        head.shell(crown,[band(m,8) for m in ['deep','blue','blue','blue','blue2','blue2']],['deep','blue'])
        head.bevel = 0
        # The projecting eyebrow curves downward towards the centre of the helmet.
        brow = []
        path = [(.003,.492,4.171,4.202),(.070,.483,4.175,4.215),
                (.155,.433,4.197,4.239),(.197,.366,4.202,4.245),
                (.221,.269,4.185,4.236),(.220,.171,4.181,4.217)]
        for j,(x,z,bottom,top) in enumerate(path):
            prev, nxt = path[max(0,j-1)], path[min(len(path)-1,j+1)]
            normal = Vector((prev[1]-nxt[1], nxt[0]-prev[0])).normalized()
            brow.append([(sign*(x+normal.x*q),y,z+normal.y*q) for y,q in [
                (bottom,-.018),(bottom+.004,0),(top-.010,-.004),(top,-.024),
                (top-.003,-.056),(bottom+.005,-.065)]])
        head.bevel = .24
        head.shell(brow, [list(('iron','deep','blue2','blue','blue','gunmetal')) for _ in brow[1:]],
                   ['gunmetal','deep'])
        head.bevel = 0
        cast(head,sign,[(.038,4.093,.462),(.076,4.105,.471),(.174,4.155,.405),
                        (.212,4.173,.288),(.217,4.140,.144),(.190,4.100,.106),
                        (.135,4.040,.274),(.078,4.034,.368)],.035,(.135,4.097,.443),'blue','gunmetal')
        # A separate narrow cheek rail traps the lateral bearing into its socket.
        cast(head,sign,[(.106,4.039,.331),(.121,4.043,.376),(.194,4.107,.229),
                        (.217,4.141,.089),(.215,4.129,-.095),(.192,4.098,-.110),
                        (.169,4.074,.095)],.022,(.190,4.099,.214),'deep','iron')
        cartridge(head,(sign*.178,4.170,.052),(sign,0,0),.067,.060,4)
        conduit(head,(sign*.063,4.033,.143),(sign*.121,4.047,.139),
                (sign*.158,4.061,-.028),(sign*.163,4.107,-.059),.011,'rubber')
    # Tapered mandible, removable breathing cassette and its recessed slots.
    cast(head,1,[(-.081,4.100,.449),(.081,4.100,.449),(.100,4.074,.424),(.058,4.032,.349),
                 (0,4.024,.329),(-.058,4.032,.349),(-.100,4.074,.424)],.041,
         (0,4.069,.463),'deep','gunmetal')
    for y,z,width in [(4.081,.461,.051),(4.071,.462,.043),(4.060,.453,.031)]:
        plate(head,[(-width,y),(width,y),(width-.006,y+.005),(-width+.006,y+.005)],
              (z-.008,z,z+.003),['iron','gunmetal','iron'])
    head.vertices=[(x,y-.054,z+.012) for x,y,z in head.vertices]
    head.pivot=(head.pivot[0],head.pivot[1]-.054,head.pivot[2]+.012)
    return head


def shoulder(part,s):
    # A single long diagonal main spaulder crosses a shorter forward guard. The free outer edge
    # turns upward and backward; there is no concentric stacked cap around the joint.
    lift=.034 if s<0 else -.022
    # A broad cast saddle with a sloping leading cheek and stepped outer wall.
    armor(part,[(3.59,s*1.177,-.156,.335,.265),(3.69,s*1.221,-.157,.445,.359),
                (3.93,s*1.222,-.187,.485,.374),(4.105,s*1.188,-.217,.421,.302),
                (4.209,s*1.157,-.260,.289,.215)],['iron','deep','blue','blue2'])
    outline=[(.765,3.902,.156),(.853,4.082,.141),(1.085,4.209,-.063),(1.397,4.193,-.203),
             (1.634,4.111,-.212),(1.728,3.973,-.097),(1.647,3.853,.159),
             (1.311,3.791,.291),(1.000,3.815,.278)]
    cast(part,s,[(x,y+lift,z) for x,y,z in outline],.122,(1.242,4.053+lift,.272),'blue2','deep')
    outline=[(1.039,3.798,.222),(1.342,3.907,.257),(1.623,4.015,.043),
             (1.739,3.953,-.111),(1.702,3.707,-.056),(1.521,3.578,.147),
             (1.222,3.509,.237),(1.120,3.580,.227)]
    cast(part,s,[(x,y+lift,z) for x,y,z in outline],.143,(1.408,3.751+lift,.372),'blue','gunmetal')
    # High external points are short armored heat exchangers with squared ends.
    armor(part,[(3.896,s*1.107,-.395,.198,.164),(4.166,s*1.183,-.442,.201,.154),
                (4.327,s*1.245,-.475,.161,.127),(4.351,s*1.249,-.473,.140,.099)],['deep','gunmetal','edge'])
    for k in range(4):
        yy=4.026+k*.063
        plate(part,mirrored([(1.087,yy),(1.306,yy+.037),(1.33,yy+.063),(1.103,yy+.038)],s),
              (-.502,-.590,-.622),['iron','gunmetal','piston'])
    skin=Skin(part)
    skin.ribbon(mirrored([(1.069,4.088),(1.191,4.108),(1.320,4.075)],s),.028 if s<0 else .015,'bone',lift=.024)
    for k in range(3):
        xx=1.354+k*.060; yy=3.745+k*.021
        skin.ribbon(mirrored([(xx,yy),(xx+.051,yy+.072)],s),.023,'iron',lift=.061)
    thigh_joint(part,s*1.114,3.723,-.126,.40,.184)


def build_arm(s):
    upper=Part('armL' if s<0 else 'armR',(s*1.035,3.783,-.123)); shoulder(upper,s)
    ex=s*1.306; ey=2.868; ez=-.070
    piston(upper,(s*1.113,3.679,-.112),(ex,ey,ez),.143)
    cast(upper,s,[(1.063,3.660,.028),(1.240,3.645,.044),(1.387,3.397,.018),(1.415,3.171,-.009),
                  (1.299,2.986,.046),(1.183,3.143,.088)],.166,(1.251,3.356,.183),'deep','iron')
    for j in range(2):
        dx=.062*j
        conduit(upper,(s*(1.010+dx),3.608,.067),(s*(1.024+dx),3.430,.202),
                (s*(1.125+dx),3.125,.133),(s*(1.235+dx),2.948,.029),.025,'rubber')
    piston(upper,(s*1.309,3.519,-.150),(s*1.389,2.973,-.087),.047)
    lower=Part('elbowL' if s<0 else 'elbowR',(ex,ey,ez));thigh_joint(lower,ex,ey,ez,.377,.154)
    shoulder_hardware(upper,s)
    for dx in (-.080,.088):
        piston(lower,(ex+dx,2.92,-.095),(ex+dx,2.66,.111),.065)
    if s>0:
        limb_shells(upper,lower,s); cannon(lower); return [upper,lower]
    armor(lower,[(2.135,-1.316,.171,.118,.121),(2.276,-1.342,.133,.180,.173),
                 (2.562,-1.371,.053,.215,.185),(2.791,-1.326,-.015,.183,.156)],
          ['gunmetal','deep','gunmetal'])
    # Near-side impact pauldron: a solid, raked knuckle shield with two converging machete-shaped chines.
    cast(lower,-1,[(1.169,2.742,.194),(1.374,2.883,.090),(1.627,2.817,-.044),
                   (1.664,2.659,-.006),(1.506,2.267,.192),(1.343,1.983,.304),
                   (1.269,2.175,.305),(1.184,2.451,.282)],.173,(1.378,2.536,.409),'blue2','deep')
    cast(lower,-1,[(1.449,2.781,.270),(1.693,2.922,-.055),(1.655,2.616,.063),
                   (1.540,2.397,.219),(1.437,2.333,.297)],.075,(1.542,2.624,.302),'gunmetal','iron')
    limb_shells(upper,lower,s)
    broaden(lower,-1.33,-1.30,2.1,2.86,1.22,1.10)
    hand=Part('handL',(-1.316,2.133,.176)); fist(hand)
    broaden(hand,-1.31,-1.31,1.84,2.13,1.19,1.12)
    return [upper,lower,hand]


def cannon(part):
    start=len(part.vertices)
    center=1.37
    # Breech, open fork and tungsten muzzle shoe have distinct silhouettes in perspective.
    arch(part,1,[(1.305,2.833,-.231,.72),(1.322,2.794,-.070,1),(center,2.777,.198,1.20),
                 (center,2.783,.535,1.27),(center,2.772,.720,1.04),(center,2.757,.784,.85)],
         .242,.224,'deep')
    arch(part,1,[(center,2.782,.563,1),(center,2.765,.779,1.03),(center,2.756,.908,.78)],.267,.186,'gunmetal')
    for i in range(5):
        z=.032+i*.097
        arch(part,1,[(center,2.991,z,1),(center,3.012,z+.018,1),(center,3.001,z+.044,1)],.168,.039,'gunmetal')
    for side in (-1,1):
        dx=side*.144
        arch(part,1,[(center+dx,2.785,.692,1.13),(center+dx,2.783,.890,1.0),
                     (center+dx,2.757,1.356,1),(center+dx,2.757,1.552,.958)],.076,.105,'blue')
        arch(part,1,[(center+dx,2.836,.718,1.13),(center+dx,2.834,.970,1),
                     (center+dx,2.814,1.483,1)],.047,.031,'piston')
        arch(part,1,[(center+side*.082,2.754,.842,1),(center+side*.082,2.757,1.398,1)],.013,.028,'brass')
        conduit(part,(1.311+side*.156,2.819,-.156),(center+side*.316,2.563,.084),
                (center+side*.318,2.535,.480),(center+side*.205,2.619,.722),.039)
    # The muzzle is a hollow, chamfered rectangle. A recessed emitter sits behind it.
    profile=[(1.390,.222,.145),(1.459,.254,.166),(1.593,.254,.166),(1.655,.223,.139),
             (1.655,.161,.090),(1.601,.144,.077),(1.427,.135,.074)]
    octagon=[(-.78,1),(.78,1),(1,.64),(1,-.60),(.73,-1),(-.73,-1),(-1,-.6),(-1,.64)]
    offset=len(part.vertices)
    for z,rx,ry in profile:
        for x,y in octagon:
            part.vertices.append((center+x*rx,2.757+y*ry,z));part.bevels.append(.43)
    for j,c in enumerate(['gunmetal','blue','edge','piston','iron','gunmetal','iron']):
        for i in range(8):
            end=(i+1)%8;nextrow=(j+1)%len(profile)
            part.faces.append((offset+j*8+i,offset+j*8+end,offset+nextrow*8+end,offset+nextrow*8+i))
            face = ('gunmetal' if i in (0,4) else 'edge') if j==3 else c
            part.colors.append(face)
    arch(part,1,[(center,2.757,1.397,1),(center,2.757,1.431,1)],.128,.074,'iron')
    arch(part,1,[(center,2.757,1.427,1),(center,2.757,1.437,1)],.061,.012,'rust')
    # Upper and lower armor shoes straddle the dark mouth, separated by the return flange.
    for side in (-1,1):
        y=2.757+side*.135
        arch(part,1,[(center,y,1.455,1.04),(center,y+side*.010,1.571,1.0),
                     (center,y,1.669,.85)],.172,.028,'deep' if side>0 else 'gunmetal')
    for sign in (-1,1):
        xx=center+sign*.202
        fastener(part,xx,2.788,1.656,.014)
        strip_outline=[(xx-.020,2.699),(xx+.009,2.699),(xx+.021,2.706),(xx-.012,2.710)]
        plate(part,strip_outline,(1.651,1.658,1.661),['rust','orange','orange'])
    # Arm tilt makes the projecting rails visible even from the front.
    for i in range(start,len(part.vertices)):
        x,y,z=part.vertices[i];part.vertices[i]=(x+.21*max(0,z)/1.655,y,z)


def finger_bearing(part, center, axis, width, radius):
    a = center-axis*width
    b = center+axis*width
    spindle(part,a,b,[(0,radius*.59),(.10,radius),(.23,radius),(.28,radius*.78),
                      (.71,radius*.78),(.76,radius),(.88,radius),(1,radius*.66)],
            ['piston','gunmetal','brass','rubber','brass','gunmetal','gunmetal'],
            sides=10,cap='gunmetal')


def finger_link(part, a, b, joint_axis, width, depth, finish, fingertip=False):
    direction = (b-a).normalized()
    side = (joint_axis - direction*joint_axis.dot(direction)).normalized()
    dorsal = direction.cross(side)
    section = [(-.68,1),(.67,1),(1,.57),(1,-.53),(.61,-1),(-.59,-1),(-1,-.53),(-1,.57)]
    stations = [(.15,.64,.65),(.26,1,1),(.70,.96,.96),
                (.94 if fingertip else .84,.64 if fingertip else .83,.79)]
    rings = [[tuple(a.lerp(b,t) + side*(u*width*w) + dorsal*(v*depth*d))
              for u,v in section] for t,w,d in stations]
    armor_sides = [finish,'blue','deep','gunmetal','rubber','gunmetal','deep','blue']
    part.shell(rings, [band('iron',8),armor_sides,armor_sides],['iron','gunmetal'])
    # Each gripping surface has an individual rubber pad with a recess at either joint.
    pad = []
    for t,w in [(.33,.56),(.38,.72),(.72,.67),(.78,.45)]:
        p = a.lerp(b,t) - dorsal*depth*.87
        pad.append([tuple(p+side*(u*width*w)-dorsal*(d*depth*.38))
                    for u,d in [(-1,0),(1,0),(.82,1),(-.82,1)]])
    part.shell(pad,[band('rubber',4) for _ in pad[1:]],['iron','rubber'])


def fist(part):
    # A rotary wrist projects from the gauntlet into a narrower palm casting.
    spindle(part,(-1.316,2.075,.169),(-1.316,2.165,.169),
            [(0,.087),(.12,.112),(.28,.112),(.33,.089),(.48,.094),(.58,.089),
             (.73,.110),(.92,.110),(1,.096)],
            ['gunmetal','deep','piston','rubber','iron','piston','gunmetal','deep'],sides=14)
    armor(part,[(1.966,-1.305,.183,.127,.060),(1.991,-1.309,.186,.158,.085),
                (2.032,-1.310,.174,.159,.095),(2.081,-1.319,.158,.123,.082),
                (2.118,-1.316,.160,.093,.069)], ['rubber','deep','gunmetal','iron'])
    # Finger roots fan out from the extensor yoke. The index remains farther
    # open than its neighbours, while the little finger folds into the palm.
    fingers = [
        [(-1.443,1.991,.234),(-1.456,1.895,.295),(-1.455,1.845,.244),(-1.442,1.864,.181)],
        [(-1.357,1.982,.251),(-1.369,1.864,.312),(-1.368,1.800,.247),(-1.357,1.826,.164)],
        [(-1.273,1.978,.255),(-1.276,1.852,.323),(-1.277,1.777,.263),(-1.272,1.791,.168)],
        [(-1.190,1.992,.245),(-1.178,1.872,.309),(-1.177,1.798,.293),(-1.185,1.769,.221)],
    ]
    axis = Vector((1,0,0))
    for digit, points in enumerate(fingers):
        joints = list(map(Vector,points))
        x,y,z = joints[0]
        width = [.028,.033,.035,.033][digit]
        root_x = -1.313 + (x+1.313)*.70
        # Individual shield leaves stand clear of the common wrist yoke.
        leaf = []
        section = [(-.82,0),(.82,0),(1,.42),(.91,.70),(.61,.94),(-.54,1),(-.88,.75),(-1,.35)]
        for t,w,h in [(0,.62,.56),(.11,.87,.94),(.25,.94,1),(.27,.94,.87),
                      (.30,.95,1),(.78,1,1),(.93,.90,.94),(1,.68,.70)]:
            cx,cy = root_x+(x-root_x)*t, 2.101+(y+.010-2.101)*t
            base = .205+(z+.010-.205)*t
            leaf.append([(cx+u*width*w,cy,base+v*.046*h) for u,v in section])
        enamel = 'blue2' if digit in (0,2) else 'blue'
        faces = ['iron','deep','blue',enamel,enamel,'blue','deep','gunmetal']
        part.shell(leaf,[faces,faces,band('gunmetal',8),faces,faces,faces,faces],['deep','gunmetal'])
        # Return tendons are exposed on the palm face, with their own couplings.
        conduit(part,(root_x,2.101,.113),(root_x,2.078,.065),(x,2.014,.055),
                (x,1.976,.143),.012 if digit else .010,'piston')
        for i,(a,b) in enumerate(zip(joints,joints[1:])):
            w = width*(1-.09*i)
            finger_bearing(part,a,axis,w*1.05,w*(1.12-.07*i))
            finger_link(part,a,b,axis,w,w*(.91-.06*i),'blue' if i==0 else 'deep',fingertip=i==2)
    # The thumb bears on an oblique saddle at the inner edge of the palm.
    thumb_axis = Vector((.59,0,-.81)).normalized()
    thumb = list(map(Vector,[(-1.177,2.071,.153),(-1.122,1.994,.237),
                              (-1.107,1.919,.300),(-1.160,1.885,.319)]))
    for i,(a,b) in enumerate(zip(thumb,thumb[1:])):
        w = .045-.005*i
        finger_bearing(part,a,thumb_axis,w*1.10,w*1.04)
        finger_link(part,a,b,thumb_axis,w,w*.90,'blue2' if i==0 else 'blue',fingertip=i==2)


def build_leg(s):
    hx=s*.415; hy=2.276; hz=-.037
    kx=s*.619; ky=1.285; kz=.179
    thigh=Part('legL' if s<0 else 'legR',(hx,hy,hz));thigh_joint(thigh,hx,hy,hz,.335,.167)
    piston(thigh,(hx,2.214,-.068),(kx,1.319,.113),.162)
    cast(thigh,s,[(.284,2.220,.137),(.436,2.298,.196),(.663,2.215,.146),(.751,2.036,.115),
                  (.693,1.797,.238),(.616,1.418,.346),(.497,1.498,.307),(.406,1.786,.228)],
             .148,(.549,1.955,.395),'blue2','deep')
    cast(thigh,s,[(.580,2.172,.271),(.757,2.112,.045),(.817,1.964,-.026),
                  (.756,1.703,.128),(.673,1.574,.236),(.673,1.827,.297)],.09,
             (.721,1.930,.249),'deep','gunmetal')
    for i in range(2):
        x=.579+i*.069
        piston(thigh,(s*x,2.135,-.153),(s*(x+.088),1.394,-.041),.045-i*.004)
        conduit(thigh,(s*(x-.193),2.185,-.190),(s*(x-.180),1.995,-.294),
                (s*(x-.090),1.586,-.253),(s*(x+.005),1.337,.014),.024)
    calf=Part('kneeL' if s<0 else 'kneeR',(kx,ky,kz));thigh_joint(calf,kx,ky,kz,.352,.141)
    # The knee is a projecting prow with swept side cheeks. Leave the round axle under its armor.
    cast(calf,s,[(.463,1.382,.270),(.592,1.548,.273),(.723,1.465,.205),(.769,1.310,.203),
                 (.699,1.197,.319),(.608,1.083,.388),(.515,1.160,.329)],.118,
             (.612,1.330,.488),'blue2','gunmetal')
    armor(calf,[(.302,s*.705,-.112,.105,.113),(.463,s*.690,-.146,.146,.146),
                (.815,s*.666,-.139,.190,.173),(1.074,s*.647,-.051,.159,.156),
                (1.210,s*.629,.107,.116,.122)],['iron','deep','gunmetal','iron'])
    cast(calf,s,[(.471,1.091,.203),(.562,1.205,.327),(.684,1.162,.333),(.767,.970,.183),
                 (.760,.737,.049),(.698,.412,.092),(.629,.307,.146),(.578,.575,.194)],.110,
             (.616,.879,.329),'blue','deep')
    # A rearward calf blade crosses the forward-leaning shin to make a hock-like silhouette.
    cast(calf,s,[(.659,1.109,-.026),(.785,1.139,-.161),(.866,1.044,-.277),(.914,.902,-.342),
                 (.810,.697,-.202),(.718,.510,-.115),(.704,.789,.001)],.098,
             (.787,.882,-.077),'gunmetal','iron')
    for i in range(2):
        x=s*(.580+i*.156)
        piston(calf,(x,.347,-.129),(x+s*.008,1.022,-.032),.048)
        conduit(calf,(x,.402,-.174),(x,.602,-.382),(x+s*.031,.906,-.363),(x+s*.029,1.147,-.053),.019)
    # Mark complete footwear shells before applying the common rolled edges.
    shoe_start=len(calf.vertices)
    thigh_joint(calf,s*.703,.284,-.085,.271,.085)
    for offset in (-.105,.105):
        xx=.711+offset
        arch(calf,s,[(xx,.130,-.156,.91),(xx,.165,.070,1.0),(xx,.128,.241,1.15),
                    (xx+offset*.20,.079,.498,.88),(xx+offset*.33,.054,.625,.36)],.088,.065,'gunmetal')
        arch(calf,s,[(xx,.075,-.029,1.0),(xx,.056,.240,1.02),
                    (xx+offset*.19,.043,.461,.88),(xx+offset*.3,.036,.565,.64)],.089,.036,'rubber')
    arch(calf,s,[(.71,.164,-.421,.50),(.705,.145,-.300,.96),(.705,.105,-.162,1.0),(.705,.133,.071,1.03)],.154,.071,'iron')
    cast(calf,s,[(.562,.317,.167),(.615,.428,.109),(.763,.384,.078),(.854,.231,.202),
                 (.825,.143,.352),(.694,.108,.438),(.599,.177,.360)],.102,(.699,.243,.339),'blue2','gunmetal')
    # Ground-bearing heel/shoe, formed instep and forward contact blocks.
    armor(calf,[(.000,s*.706,-.124,.195,.268),(.041,s*.706,-.128,.221,.275),
                (.146,s*.706,-.124,.226,.275),(.224,s*.704,-.102,.182,.239),
                (.298,s*.704,-.088,.143,.161)],['rubber','iron','gunmetal','deep'])
    armor(calf,[(.000,s*.707,.293,.177,.205),(.043,s*.708,.294,.206,.229),
                (.130,s*.708,.282,.210,.217),(.218,s*.707,.223,.181,.177)],['rubber','gunmetal','deep'])
    shoe_vertices=range(shoe_start,len(calf.vertices))
    for sign in (-1,1):
        piston(calf,(s*(.709+sign*.115),.148,-.206),(s*(.695+sign*.122),.514,-.121),.047)
    limb_shells(thigh,calf,s,leg=True)
    cleat_vertices=limb_hardware(thigh,calf,s)
    calf.foot_vertices=[*shoe_vertices,*cleat_vertices]
    bearing_cover(calf,s,.854,1.278,.147)
    shin_service(thigh,calf,s)
    return [thigh,calf]


def detach_foot(knee, source_vertices):
    """Split complete boot castings after evaluating the shared bevel and normals."""
    side = knee.name[-1]
    shoe_group = knee.vertex_groups.new(name="Foot shell")
    shoe_group.add(source_vertices, 1, "REPLACE")
    bpy.ops.object.select_all(action="DESELECT")
    knee.select_set(True)
    bpy.context.view_layer.objects.active = knee
    # The bevel's overlap limit is computed on the complete factory casting.
    # Splitting first would change its amount on every sole edge.
    for modifier in list(knee.modifiers):
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    knee.vertex_groups.active_index = knee.vertex_groups["Foot shell"].index
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.vertex_group_select()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    foot = next(obj for obj in bpy.context.selected_objects if obj != knee)
    foot.name = foot.data.name = "foot" + side
    for obj in (knee, foot):
        obj.vertex_groups.remove(obj.vertex_groups["Foot shell"])
    # The existing lateral axle after the shin's width/depth adjustment. Snap
    # its offset on the same millimetre grid as the exported parent pivot.
    sign = -1 if side == "L" else 1
    axle = Vector(blender_axes((sign*.7026, .284*1.05, -.085*1.08)))
    offset = Vector(tuple(round(v,3) for v in (axle-knee.location)))
    foot.data.transform(Matrix.Translation(-offset))
    foot.location += offset
    grain = foot.data.attributes.new("casting_grain_offset","FLOAT_VECTOR","POINT")
    grain.data.foreach_set("vector", list(offset)*len(foot.data.vertices))
    foot.data.update()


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


class AmbientVisibility:
    """Short-range diffuse occlusion from all castings in the neutral assembly."""

    def __init__(self, objects, depsgraph):
        vertices, triangles = [], []
        for obj in objects:
            evaluated = obj.evaluated_get(depsgraph)
            mesh = evaluated.to_mesh()
            try:
                offset = len(vertices)
                mesh.calc_loop_triangles()
                vertices.extend(evaluated.matrix_world @ vertex.co for vertex in mesh.vertices)
                triangles.extend(tuple(offset + index for index in t.vertices) for t in mesh.loop_triangles)
            finally:
                evaluated.to_mesh_clear()
        self.tree = BVHTree.FromPolygons(vertices, triangles, all_triangles=True)
        self.rays = []
        for i in range(12):
            radius = ((i + .5) / 12) ** .5
            angle = i * 2.39996323
            self.rays.append((radius * cos(angle), radius * sin(angle), (1 - radius*radius) ** .5))

    def sample(self, point, normal):
        normal = normal.normalized()
        tangent = normal.orthogonal().normalized()
        bitangent = normal.cross(tangent)
        origin = point + normal * .0028
        total = 0
        for x,y,z in self.rays:
            direction = tangent*x + bitangent*y + normal*z
            _, _, index, distance = self.tree.ray_cast(origin, direction, .23)
            total += 1 if index is None else min(1, (distance/.23) ** .64)
        return round(255*(.19 + .81*(total/len(self.rays)) ** 1.12))


def export_part(obj, depsgraph, indices_by_name, palette, visibility):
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
        occlusion = array('B')
        visibility_cache = {}
        origin = evaluated.matrix_world.translation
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
                    cache_key = (vid, normal)
                    if cache_key not in visibility_cache:
                        visibility_cache[cache_key] = visibility.sample(origin + vertices[vid], geometric if override else smooth[lid])
                    occlusion.append(visibility_cache[cache_key])
                indices.append(lookup[key])
        return {"name": obj.name, "pivot": game_values(evaluated.matrix_world.translation),
                "parent": PARENTS.get(obj.name), "q": quantizer, "p": packed(pos), "n": packed(norm),
                "c": packed(color), "a": packed(occlusion), "i": packed(indices), "triangles":len(indices)//3}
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
        for part in parts:
            part.vertices=[(x,y*1.05,z) for x,y,z in part.vertices]
            part.pivot=(part.pivot[0],part.pivot[1]*1.05,part.pivot[2])
        objects = [part.as_blender_object(materials) for part in parts]
        bpy.context.view_layer.update()
        for part in parts:
            if part.name in ("kneeL", "kneeR"):
                detach_foot(bpy.data.objects[part.name], part.foot_vertices)
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = None
        bpy.context.view_layer.update()
        for child_name, parent_name in PARENTS.items():
            child, parent = bpy.data.objects[child_name], bpy.data.objects[parent_name]
            world = child.matrix_world.copy()
            child.parent = parent
            child.matrix_world = world
        bpy.context.view_layer.update()
        socket = bpy.data.objects.new("muzzleSocket",None)
        bpy.context.collection.objects.link(socket)
        socket.empty_display_type = "PLAIN_AXES"
        socket.empty_display_size = .08
        socket.parent = bpy.data.objects["elbowR"]
        socket.location = socket.parent.matrix_world.inverted() @ Vector(blender_axes(MUZZLE))
        bpy.context.view_layer.update()
        objects = [bpy.data.objects[name] for name in PART_NAMES]
        if args.blend:
            frame_scene()
            bpy.ops.wm.save_as_mainfile(filepath=str((args.output / "jaeger.blend").resolve()), compress=True)
    indices_by_name = {name: index for index, name in enumerate(PALETTE)}
    palette = [material_hex(bpy.data.materials[name]) if name in bpy.data.materials else default
               for name, default in PALETTE.items()]
    depsgraph = bpy.context.evaluated_depsgraph_get()
    visibility = AmbientVisibility(objects, depsgraph)
    parts = [export_part(obj, depsgraph, indices_by_name, palette, visibility) for obj in objects]
    finishes = []
    for name in indices_by_name:
        material = bpy.data.materials.get(name)
        shader = next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None) if material and material.node_tree else None
        values = [shader.inputs[label].default_value for label in ("Roughness", "Metallic", "Emission Strength")] if shader else FINISHES.get(name, (None, .52, .45, 0))[1:]
        if shader and max(shader.inputs["Emission Color"].default_value[:3]) <= 0:
            values[2] = 0
        finishes.append([round(float(v),3) for v in values])
    socket = bpy.data.objects.get("muzzleSocket")
    muzzle_position = game_values(socket.matrix_world.translation) if socket else list(MUZZLE)
    data = {"format": 2, "scale":4096, "palette": palette, "finishes": finishes, "parts": parts, "sockets": {"muzzle": {"parent": "elbowR", "position": muzzle_position}}}
    output = args.output / "jaeger-mesh.json"
    output.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    triangles = sum(part["triangles"] for part in data["parts"])
    print(f"Wrote {output} ({output.stat().st_size} bytes, {triangles} triangles, Blender {bpy.app.version_string})")


if __name__ == "__main__":
    main()
