"""The tools the agent can run in FreeCAD.

Each takes the chat's document (None when no document is open) and the arguments
dict, and returns a dict with "text" and optionally "image" (a PNG in base64).
"""

import base64
import contextlib
import io
import os
import tempfile
import traceback

import FreeCAD as App
import FreeCADGui as Gui

from .timelimit import TimeLimit, TimeLimitExceeded

MAX_OBJECTS = 300
MAX_OUTPUT = 30000
SCRIPT_LIMIT_S = 120

SCREENSHOT_SIZE = (1024, 768)

# Camera orientations as quaternions.
_VIEWS = {
    "iso": (0.424708, 0.17592, 0.339851, 0.820473),
    "top": (0, 0, 0, 1),
    "bottom": (1, 0, 0, 0),
    "front": (0.707107, 0, 0, 0.707107),
    "rear": (0, 0.707107, 0.707107, 0),
    "right": (0.5, 0.5, 0.5, 0.5),
    "left": (-0.5, 0.5, 0.5, -0.5),
}

# Properties worth showing in the document overview, when an object has them.
_KEY_PROPERTIES = (
    "Length", "Width", "Height", "Radius", "Radius1", "Radius2", "Size", "Angle", "Diameter", "Depth",
    "Type", "Occurrences", "Reversed", "Midplane", "Placement",
)


class ToolError(Exception):
    """A failure the model should read and act on."""


def run(name, args, document):
    """Run a tool in the document with that name; None means the active document."""
    tool = TOOLS.get(name)
    if tool is None:
        raise ToolError(f"Unknown tool: {name}")
    if document is not None and document not in App.listDocuments():
        raise ToolError("The document this chat belongs to has been closed.")
    result = tool(App.getDocument(document) if document else App.ActiveDocument, args)
    text = result["text"]
    if len(text) > MAX_OUTPUT:
        result["text"] = f"{text[:MAX_OUTPUT]}\n[output cut: {len(text)} characters in total]"
    return result


def _has_error(obj):
    return "Invalid" in obj.State


def _parent_name(obj):
    parent = obj.getParentGeoFeatureGroup() or obj.getParentGroup()
    return parent.Name if parent else None


def _describe(obj):
    parts = [f'{obj.Name} "{obj.Label}"' if obj.Label != obj.Name else obj.Name, obj.TypeId]
    parent = _parent_name(obj)
    if parent:
        parts.append(f"in {parent}")
    if not obj.ViewObject or not obj.ViewObject.Visibility:
        parts.append("hidden")
    if _has_error(obj):
        parts.append(f"ERROR: {obj.getStatusString()}")
    for name in _KEY_PROPERTIES:
        if name not in obj.PropertiesList:
            continue
        value = getattr(obj, name)
        if name == "Placement":
            if value.isIdentity():
                continue
            value = f"pos {tuple(round(v, 4) for v in value.Base)} ypr {tuple(round(v, 4) for v in value.Rotation.toEuler())}"
        elif name in ("Reversed", "Midplane") and not value:
            continue
        parts.append(f"{name}={value}")
    if obj.isDerivedFrom("Sketcher::SketchObject"):
        parts.append(f"geometry={obj.GeometryCount} constraints={obj.ConstraintCount} fullyConstrained={obj.FullyConstrained}")
    if obj.isDerivedFrom("PartDesign::Body"):
        parts.append(f"tip={obj.Tip.Name if obj.Tip else None}")
        if not obj.Shape.isNull():
            box = obj.Shape.BoundBox
            parts.append(
                f"x {box.XMin:.4g}..{box.XMax:.4g} y {box.YMin:.4g}..{box.YMax:.4g} z {box.ZMin:.4g}..{box.ZMax:.4g} "
                f"valid={obj.Shape.isValid()}"
            )
    return " | ".join(parts)


def get_document(doc, _args):
    if doc is None:
        return {"text": "No document is open."}
    lines = [
        f'Document: {doc.Name} "{doc.Label}"',
        f"File: {doc.FileName or 'not saved yet'}",
        f"Unsaved changes: {'yes' if Gui.getDocument(doc.Name).Modified else 'no'}",
        f"Workbench: {Gui.activeWorkbench().name()}",
    ]
    edited = Gui.getDocument(doc.Name).getInEdit()
    lines.append(f"In edit: {edited.Object.Name if edited else 'nothing'}")
    selection = [
        f"{item.ObjectName}{' (' + ', '.join(item.SubElementNames) + ')' if item.SubElementNames else ''}"
        for item in Gui.Selection.getSelectionEx(doc.Name)
    ]
    lines.append(f"Selection: {'; '.join(selection) or 'nothing'}")

    origins = [obj for obj in doc.Objects if obj.isDerivedFrom("App::Origin")]
    hidden = {obj.Name for origin in origins for obj in (origin, *origin.OriginFeatures)}
    objects = [obj for obj in doc.Objects if obj.Name not in hidden]
    lines.append(f"Objects ({len(objects)}):")
    lines += [f"- {_describe(obj)}" for obj in objects[:MAX_OBJECTS]]
    if len(objects) > MAX_OBJECTS:
        lines.append(f"[{len(objects) - MAX_OBJECTS} more objects not listed]")
    return {"text": "\n".join(lines)}


def _bounds(objects):
    box = App.BoundBox()
    for obj in objects:
        # Datum planes and axes report huge boxes; only things with a real size are framed.
        part = obj.ViewObject.getBoundingBox() if obj.ViewObject else None
        if part and part.isValid() and part.DiagonalLength < 1e6:
            box.add(part)
    return box


def take_screenshot(doc, args):
    if doc is None:
        raise ToolError("No document is open.")
    view = Gui.activeView()
    # Rendering a view that is not in front can crash FreeCAD.
    if App.ActiveDocument != doc or not hasattr(view, "saveImage"):
        raise ToolError("The 3D view of this document is not in front. Ask the user to switch to it.")
    from pivy import coin

    objects = []
    for name in args.get("objects") or []:
        obj = doc.getObject(name)
        if obj is None:
            raise ToolError(f"No object is named {name}.")
        objects.append(obj)
    direction = args.get("view", "current")
    width, height = SCREENSHOT_SIZE
    saved_camera = view.getCamera()
    handle, path = tempfile.mkstemp(suffix=".png")
    os.close(handle)
    try:
        if direction != "current" or objects:
            camera = view.getCameraNode()
            if direction != "current":
                camera.orientation.setValue(*_VIEWS[direction])
            box = _bounds(objects or [obj for obj in doc.RootObjects if obj.ViewObject and obj.ViewObject.Visibility])
            if not box.isValid():
                raise ToolError("There is nothing visible to frame.")
            camera.viewBoundingBox(
                coin.SbBox3f(box.XMin, box.YMin, box.ZMin, box.XMax, box.YMax, box.ZMax), width / height, 1.0
            )
        view.saveImage(path, width, height, "Current")
        with open(path, "rb") as file:
            data = file.read()
    finally:
        view.setCamera(saved_camera)
        os.remove(path)
    if not data:
        raise ToolError("FreeCAD could not render the view.")
    framed = f", framed on {', '.join(obj.Name for obj in objects)}" if objects else ""
    return {"text": f"Screenshot, {direction} view{framed}.", "image": base64.b64encode(data).decode()}


def run_python(doc, args):
    name = doc.Name if doc else None
    output = io.StringIO()
    namespace = {"__name__": "__agentcad__", "App": App, "FreeCAD": App, "Gui": Gui, "FreeCADGui": Gui, "doc": doc}

    def doc_is_open():
        return name is not None and name in App.listDocuments()

    if doc:
        doc.openTransaction(f"AgentCAD: {args['purpose']}")
    try:
        with contextlib.redirect_stdout(output), TimeLimit(SCRIPT_LIMIT_S):
            exec(compile(args["code"], "<script>", "exec"), namespace)
        if doc_is_open():
            doc.recompute()
    except (Exception, SystemExit, TimeLimitExceeded) as error:
        if doc_is_open():
            doc.abortTransaction()
            doc.recompute()
        # The first frame is this file; the model only needs its own script's frames.
        trace = "".join(traceback.format_exception(type(error), error, error.__traceback__.tb_next))
        if isinstance(error, TimeLimitExceeded):
            trace += f"The script was stopped after {SCRIPT_LIMIT_S} seconds."
        printed = output.getvalue()
        raise ToolError(
            f"{trace.strip()}\nThe changes to the document were rolled back."
            + (f"\nPrinted before the error:\n{printed}" if printed else "")
        ) from None
    if not doc_is_open():
        return {"text": output.getvalue() or "The script ran and printed nothing."}
    doc.commitTransaction()
    result = output.getvalue() or "The script ran and printed nothing.\n"
    broken = [f"{obj.Name}: {obj.getStatusString()}" for obj in doc.Objects if _has_error(obj)]
    if broken:
        result += "\nObjects with errors after recompute:\n" + "\n".join(broken)
    return {"text": result}


TOOLS = {
    "get_document": get_document,
    "take_screenshot": take_screenshot,
    "run_python": run_python,
}
