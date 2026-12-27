import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { Approvals } from "./approvals.ts";
import type { FreeCadBridge } from "./freecad.ts";

const RUN_PYTHON = "run_python";

/** The Pi extension that gives the model its FreeCAD tools. */
export function freecadExtension(bridge: FreeCadBridge, approvals: Approvals) {
  return (pi: ExtensionAPI): void => {
    pi.registerTool({
      name: "get_document",
      label: "Read document",
      description:
        "Read the FreeCAD document this chat belongs to: file, unsaved changes, object being edited, the user's current selection " +
        "(object and sub-elements such as Face3), and every object with its name, label, type, parent, visibility, " +
        "errors and key dimensions in mm.",
      parameters: Type.Object({}),
      annotations: { readOnlyHint: true },
      executionMode: "sequential",
      execute: async (_id, _params, signal) => ({
        content: await bridge.call("get_document", {}, signal),
        details: undefined,
      }),
    });

    pi.registerTool({
      name: "take_screenshot",
      label: "Take screenshot",
      description:
        "See the 3D view. Returns an image that you and the user both see. Objects hidden in FreeCAD are not shown. " +
        "The user's own camera is left as it is.",
      parameters: Type.Object({
        view: Type.Optional(
          Type.Union(
            ["current", "iso", "front", "rear", "left", "right", "top", "bottom"].map((view) => Type.Literal(view)),
            {
              description:
                "Direction to look from. `current` (the default) is exactly what the user sees; the others frame everything visible.",
            },
          ),
        ),
        objects: Type.Optional(
          Type.Array(Type.String(), { description: "Names of objects to frame instead, to look at a detail closely." }),
        ),
      }),
      annotations: { readOnlyHint: true },
      executionMode: "sequential",
      execute: async (_id, params, signal) => ({
        content: await bridge.call("take_screenshot", params, signal),
        details: undefined,
      }),
    });

    pi.registerTool({
      name: RUN_PYTHON,
      label: "Run Python",
      description:
        "Run Python inside FreeCAD, in the GUI thread. `App`, `Gui` and `doc` (the document this chat belongs to) are " +
        "defined. Use `doc`, not App.ActiveDocument: the user may be looking at another document. Only what the script " +
        "prints is returned. `doc` is recomputed afterwards, and all changes to it " +
        "become one undo step; if the script raises or runs longer than 120 seconds, they are rolled back. Do not open or commit transactions, and do " +
        "not save the file unless the user asked for it. The user is asked for permission before the script runs.",
      parameters: Type.Object({
        purpose: Type.String({
          description: "What the script does, in a few words the user understands. Shown to the user and as the undo name.",
        }),
        code: Type.String({ description: "Python source code" }),
      }),
      annotations: { destructiveHint: true, openWorldHint: true },
      executionMode: "sequential",
      execute: async (_id, params, signal) => ({
        content: await bridge.call(RUN_PYTHON, params, signal),
        details: undefined,
      }),
    });

    pi.on("tool_call", async (event, ctx) => {
      if (event.toolName !== RUN_PYTHON) return;
      if (await approvals.request(event.toolCallId, ctx.signal)) return;
      return { block: true, reason: "The user did not allow this script. Ask what they want instead of retrying it." };
    });
  };
}
