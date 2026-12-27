"""Finds the Node.js installation that runs the agent."""

import glob
import os
import re
import subprocess

from .process import child_environment

# The oldest version Pi supports.
MIN_VERSION = (22, 19, 0)

# FreeCAD started from the desktop does not see what a shell adds to PATH, so version managers are searched too.
_PLACES = (
    "/usr/local/bin/node",
    "/usr/bin/node",
    "~/.local/bin/node",
    "~/.nvm/versions/node/*/bin/node",
    "~/.volta/tools/image/node/*/bin/node",
    "~/.local/share/fnm/node-versions/*/installation/bin/node",
    "~/.local/share/mise/installs/node/*/bin/node",
    "~/.asdf/installs/nodejs/*/bin/node",
    "/home/linuxbrew/.linuxbrew/bin/node",
)


class NodeError(Exception):
    """No usable Node.js; the message tells the user what to do."""


def _version(path):
    try:
        result = subprocess.run([path, "--version"], env=child_environment(), capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return None
    match = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)", result.stdout.strip())
    return tuple(int(part) for part in match.groups()) if match else None


def find_node():
    """Return the path of the first usable Node.js on PATH, else the newest one elsewhere."""
    on_path = [os.path.join(folder, "node") for folder in os.environ.get("PATH", "").split(os.pathsep) if folder]
    elsewhere = [path for place in _PLACES for path in glob.glob(os.path.expanduser(place))]
    found = {}
    for path in dict.fromkeys(on_path + elsewhere):
        if not os.access(path, os.X_OK) or os.path.isdir(path):
            continue
        version = _version(path)
        if version is None:
            continue
        if path in on_path and version >= MIN_VERSION:
            return path
        found[path] = version

    needed = ".".join(str(part) for part in MIN_VERSION)
    if not found:
        raise NodeError(f"AgentCAD needs Node.js {needed} or newer, and none was found.\n\nInstall it from https://nodejs.org")
    path, version = max(found.items(), key=lambda item: item[1])
    if version < MIN_VERSION:
        raise NodeError(
            f"AgentCAD needs Node.js {needed} or newer. The newest one found is "
            f"{'.'.join(str(part) for part in version)} ({path}).\n\nInstall a newer one from https://nodejs.org"
        )
    return path
