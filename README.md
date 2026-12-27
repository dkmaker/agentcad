# AgentCAD

An AI assistant in a panel inside FreeCAD. Ask about the part you have open, or describe what you want changed, and it does the work in the model.

- **Reads and sees the model:** the feature tree, dimensions, your selection, and screenshots of the 3D view.
- **Changes the model** by running Python in FreeCAD. It asks you first, and each change is one step in Undo.
- **Remembers:** chats belong to the FreeCAD file they were held in and come back when you open it.
- **Your own key:** it uses Claude through your Anthropic or OpenRouter API key.

This is an early version. Save your work before you let it change something.

## Requirements

| | |
|---|---|
| System | Linux with X11 or XWayland. Windows and macOS are not supported yet. |
| FreeCAD | 26.3 or newer. Tested with the AppImage on Ubuntu 26.04. Flatpak and Snap builds are not tested and probably do not work. |
| Node.js | 22.19 or newer, from [nodejs.org](https://nodejs.org) or a version manager such as nvm |
| WebKitGTK | For the chat window. On Debian and Ubuntu: `sudo apt install python3-gi gir1.2-webkit2-4.1` |
| API key | From [Anthropic](https://console.anthropic.com) or [OpenRouter](https://openrouter.ai) |

AgentCAD checks for these when it starts and tells you what is missing.

## Install

1. In FreeCAD, open **Edit → Preferences → Addon Manager**.
2. Under **Custom repositories**, add `https://github.com/dkmaker/agentcad` with branch `release`.
3. Open **Tools → Addon Manager**, find **AgentCAD** and install it.
4. Restart FreeCAD and choose **View → AgentCAD**.
5. Enter your API key in the panel.

New versions show up as updates in the Addon Manager. Restart FreeCAD after an update.

**Without the Addon Manager:** download the zip from [Releases](https://github.com/dkmaker/agentcad/releases), unpack it into FreeCAD's `Mod` folder, for example `~/.local/share/FreeCAD/v26-3/Mod/`, and restart FreeCAD.

## Safety and privacy

- **Scripts can do anything your user account can**, including deleting files. AgentCAD shows each script before it runs. "Always in this chat" turns that question off until you start or open another chat, so use it only when you are comfortable with that. Be careful with FreeCAD files from people you do not trust: names and labels in them are read by the assistant.
- **What is sent:** your messages, the contents of the document it reads, script output and screenshots go to the provider whose key you use, and that provider bills you.
- **What is stored:** keys, settings and chats are in `~/.local/share/AgentCAD/` on your computer. The key is stored as plain text in a file that only your user can read.

## Uninstall

Remove it in the Addon Manager. Delete `~/.local/share/AgentCAD/` to remove your keys and chats too.

## Development

The source is on the [`main`](https://github.com/dkmaker/agentcad/tree/main) branch, see [DEVELOPMENT.md](https://github.com/dkmaker/agentcad/blob/main/DEVELOPMENT.md). The `release` branch holds only the built addon.

## License

[MIT](LICENSE). AgentCAD is built on [Pi](https://github.com/earendil-works/pi) and [assistant-ui](https://github.com/assistant-ui/assistant-ui). The licenses of everything it includes are in `THIRD_PARTY_LICENSES.txt` in `runtime/` and `web/`. AgentCAD is not affiliated with FreeCAD or Anthropic.
