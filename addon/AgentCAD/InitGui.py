import os as _os
import sys as _sys

try:
    _addon_dir = _os.path.dirname(_os.path.abspath(__file__))
except NameError:
    import inspect as _inspect
    _addon_dir = _os.path.dirname(_os.path.abspath(_inspect.getfile(_inspect.currentframe())))
if _addon_dir not in _sys.path:
    _sys.path.insert(0, _addon_dir)

try:
    # The command and its menu entry must exist before the first workbench is activated.
    from agentcad import panel as _agentcad_panel
    _agentcad_panel.register()
except Exception as _e:
    import FreeCAD as _FreeCAD
    _FreeCAD.Console.PrintError(f"AgentCAD failed to load: {_e}\n")
