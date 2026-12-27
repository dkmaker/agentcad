# Developing AgentCAD

## Parts

| Folder | What it is |
|---|---|
| `addon/AgentCAD/` | The FreeCAD addon. `runtime/` and `web/` in it are build output. |
| `addon/AgentCAD/agentcad/` | Python in FreeCAD: `panel.py` (dock, relay), `tools.py` (the tools), `timelimit.py` (stops endless scripts), `node.py` (finds Node.js), `process.py` (child processes), `webview.py` (web view process), `xfocus.py` (its keyboard focus). |
| `agent/` | The agent: the Pi SDK with one extension (`extension.ts`) that declares the tools and asks for permission. |
| `web/` | The chat: React with assistant-ui. |

FreeCAD starts two child processes, the agent (Node.js) and the web view (system Python with WebKitGTK), and relays JSON lines between them on the Qt event loop. The records are defined in `agent/src/protocol.ts`. No network port is opened.

FreeCAD's own Qt has no browser engine, so the web view is a separate X11 window embedded in the dock.

## Build and test

```bash
npm install
npm run build
npm test
```

`npm test` runs the built agent against a local stand-in for the Anthropic API, and the time limit for scripts. The panel, the web view and the other tools have no automated tests: try them in FreeCAD.

To run your working copy, link it and restart FreeCAD:

```bash
ln -s "$PWD/addon/AgentCAD" ~/.local/share/FreeCAD/v26-3/Mod/AgentCAD
```

Do not have the Addon Manager's copy (`Mod/agentcad`) installed at the same time.

## Chats and documents

`pi/chat-documents.json` in the data folder maps chats to the document's `Uid`, which is stored in the `.FCStd` file. The link survives renaming and moving; copies of a file share its chats.

## Adding a tool

1. Register it in `agent/src/extension.ts` with a description and a parameter schema.
2. Add the function to `TOOLS` in `addon/AgentCAD/agentcad/tools.py`. It gets the chat's document and the arguments as a dict, returns a dict with `text` and optionally `image`, and raises `ToolError` for failures the model should act on.

## Releasing

1. Raise the version: `npm version --no-git-tag-version patch` (or `minor`), and commit it.
2. Run `npm run release`.

It builds and tests, commits the built addon to the `release` branch and makes a GitHub release with a zip.

`release` must stay the repository's default branch. The Addon Manager clones the default branch when it checks an installed copy for updates, whatever branch the user chose, so it has to be the installable one. It must also only move forward, never be force-pushed.
