"""The AgentCAD dock: runs the agent and the web view, relays between them and runs tools."""

import collections
import json
import os
import time
import traceback

import FreeCAD as App
import FreeCADGui as Gui
from PySide import QtCore, QtGui, QtWidgets

from . import tools
from .node import NodeError, find_node
from .process import JsonProcess

ADDON_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(os.path.expanduser("~"), ".local", "share", "AgentCAD")
SYSTEM_PYTHON = "/usr/bin/python3"

# Tools wait while the user is in a dialog or menu or is dragging, for at most this long.
BUSY_RETRY_MS = 200
BUSY_LIMIT_S = 60

_panel = None


def _user_is_busy():
    app = QtWidgets.QApplication
    return bool(
        app.activeModalWidget() or app.activePopupWidget() or app.mouseButtons() != QtCore.Qt.NoButton
    )


class _DocumentObserver:
    """Calls back when the active document, or its name, may have changed."""

    def __init__(self, callback):
        self._callback = callback

    def slotActivateDocument(self, _doc):
        self._callback()

    def slotDeletedDocument(self, _doc):
        self._callback()

    def slotRelabelDocument(self, _doc):
        self._callback()


class Panel(QtWidgets.QDockWidget):
    def __init__(self, parent):
        super().__init__("AgentCAD", parent)
        self.setObjectName("AgentCAD")
        self.setMinimumWidth(340)
        self._agent = None
        self._view = None
        self._requests = collections.deque()
        self._running_tool = False
        self._retry = QtCore.QTimer(self, singleShot=True, interval=BUSY_RETRY_MS)
        self._retry.timeout.connect(self._run_tools)
        # A document is still listed while its observers hear that it is closing, so look afterwards.
        self._document_changed = QtCore.QTimer(self, singleShot=True, interval=0)
        self._document_changed.timeout.connect(self._send_document)
        self._sent_document = None
        self._observer = _DocumentObserver(self._document_changed.start)
        App.addDocumentObserver(self._observer)
        QtWidgets.QApplication.instance().aboutToQuit.connect(self.stop)

    def start(self):
        self.stop()
        if QtGui.QGuiApplication.platformName() != "xcb":
            self._show_message("AgentCAD needs FreeCAD to run through X11 (XWayland).")
            return
        try:
            node = find_node()
        except NodeError as error:
            self._show_message(str(error))
            return
        self._show_message("Starting…", retry=False)
        self._agent = JsonProcess(
            node,
            [os.path.join(ADDON_DIR, "runtime", "agent.mjs")],
            {
                "AGENTCAD_DATA_DIR": DATA_DIR,
                "PI_CODING_AGENT_DIR": os.path.join(DATA_DIR, "pi"),
                "PI_OFFLINE": "1",
                "PI_TELEMETRY": "0",
            },
            self,
        )
        self._agent.line.connect(self._on_agent_line)
        self._agent.stopped.connect(lambda error: self._on_stopped("The agent stopped", error))
        self._sent_document = None
        self._send_document()
        self._view = JsonProcess(
            SYSTEM_PYTHON,
            [os.path.join(ADDON_DIR, "agentcad", "webview.py"), os.path.join(ADDON_DIR, "web")],
            {"GDK_BACKEND": "x11"},
            self,
        )
        self._view.line.connect(self._on_view_line)
        self._view.stopped.connect(lambda error: self._on_stopped("The chat window stopped", error))

    def stop(self):
        self._requests.clear()
        for process in (self._view, self._agent):
            if process:
                process.stop()
                process.deleteLater()
        self._view = self._agent = None

    def _on_stopped(self, title, error):
        self.stop()
        if "WebKit2" in error and "not available" in error:
            error = "WebKitGTK is missing. Install it with:\nsudo apt install python3-gi gir1.2-webkit2-4.1"
        elif "No module named 'gi'" in error:
            error = "PyGObject is missing. Install it with:\nsudo apt install python3-gi gir1.2-webkit2-4.1"
        self._show_message(f"{title}.\n\n{error}".strip())

    def _show_message(self, text, retry=True):
        body = QtWidgets.QWidget()
        layout = QtWidgets.QVBoxLayout(body)
        label = QtWidgets.QLabel(text, wordWrap=True)
        label.setTextInteractionFlags(QtCore.Qt.TextSelectableByMouse)
        layout.addWidget(label)
        if retry:
            button = QtWidgets.QPushButton("Restart")
            button.clicked.connect(self.start)
            layout.addWidget(button)
        layout.addStretch()
        self._replace_widget(body)

    def _replace_widget(self, widget):
        old = self.widget()
        self.setWidget(widget)
        if old:
            old.deleteLater()

    def _send_document(self):
        """Tell the agent which document is active, so it can open that document's chat."""
        doc = App.ActiveDocument
        document = {"uid": doc.Uid, "name": doc.Name, "label": doc.Label} if doc else None
        if self._agent and document != self._sent_document:
            self._sent_document = document
            self._agent.write_line(json.dumps({"type": "document", "document": document}).encode())

    def _on_view_line(self, line):
        record = json.loads(line)
        if record["type"] == "window":
            window = QtGui.QWindow.fromWinId(record["id"])
            self._replace_widget(QtWidgets.QWidget.createWindowContainer(window))
        else:
            self._agent.write_line(line)

    def _on_agent_line(self, line):
        record = json.loads(line)
        if record["to"] == "ui":
            self._view.write_line(line)
        elif record["type"] == "tool_cancel":
            self._requests = collections.deque(item for item in self._requests if item[1]["id"] != record["id"])
        else:
            self._requests.append((time.monotonic() + BUSY_LIMIT_S, record))
            self._run_tools()

    def _run_tools(self):
        # A tool can process events, which can bring the next request in here.
        if self._running_tool:
            return
        while self._requests:
            deadline, request = self._requests[0]
            busy = _user_is_busy()
            if busy and time.monotonic() < deadline:
                self._retry.start()
                return
            self._requests.popleft()
            if busy:
                reply = {"ok": False, "error": "FreeCAD is waiting for the user: a dialog or menu is open."}
            else:
                reply = self._run_tool(request)
            if self._agent:
                self._agent.write_line(json.dumps({"type": "tool_result", "id": request["id"], **reply}).encode())

    def _run_tool(self, request):
        self._running_tool = True
        QtWidgets.QApplication.setOverrideCursor(QtCore.Qt.WaitCursor)
        try:
            return {"ok": True, **tools.run(request["tool"], request["args"], request["document"])}
        except tools.ToolError as error:
            return {"ok": False, "error": str(error)}
        except Exception as error:
            App.Console.PrintError(f"AgentCAD: {request['tool']} failed\n{traceback.format_exc()}")
            return {"ok": False, "error": f"{type(error).__name__}: {error}"}
        finally:
            QtWidgets.QApplication.restoreOverrideCursor()
            self._running_tool = False


def show():
    """Show the panel; the first call creates it and starts its processes."""
    global _panel
    if _panel is None:
        window = Gui.getMainWindow()
        _panel = Panel(window)
        window.addDockWidget(QtCore.Qt.RightDockWidgetArea, _panel)
        _panel.start()
    _panel.show()
    _panel.raise_()


class ToggleCommand:
    def GetResources(self):
        return {"MenuText": "AgentCAD", "ToolTip": "Show or hide the AgentCAD assistant"}

    def Activated(self, _index=0):
        if _panel is not None and _panel.isVisible():
            _panel.hide()
        else:
            show()

    def IsActive(self):
        return True


class _ViewMenu:
    def modifyMenuBar(self):
        # The anchor must be a direct entry of the menu; entries in submenus are not found.
        return [{"insert": "AgentCAD_Toggle", "menuItem": "Std_DockViewMenu", "after": ""}]


def register():
    Gui.addCommand("AgentCAD_Toggle", ToggleCommand())
    Gui.addWorkbenchManipulator(_ViewMenu())
