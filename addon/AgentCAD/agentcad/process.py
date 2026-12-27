"""Child processes that exchange JSON lines with FreeCAD on the Qt event loop."""

import os

from PySide import QtCore

# The AppImage points library and Python paths into itself; children get only what they need.
_KEEP_ENV = (
    "HOME", "USER", "LANG", "LC_ALL", "DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS",
    "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy",
)
_STDERR_KEEP = 4000


def child_environment():
    """The environment for programs that are not part of FreeCAD."""
    return {"PATH": "/usr/bin:/bin", **{name: os.environ[name] for name in _KEEP_ENV if name in os.environ}}


class JsonProcess(QtCore.QObject):
    """Runs a program and emits each line it writes to stdout as bytes."""

    line = QtCore.Signal(bytes)
    stopped = QtCore.Signal(str)

    def __init__(self, program, arguments, env, parent=None):
        super().__init__(parent)
        self._buffer = b""
        self._stderr = b""
        self._stopping = False
        self._process = QtCore.QProcess(self)
        environment = QtCore.QProcessEnvironment()
        for name, value in {**child_environment(), **env}.items():
            environment.insert(name, value)
        self._process.setProcessEnvironment(environment)
        self._process.readyReadStandardOutput.connect(self._read_stdout)
        self._process.readyReadStandardError.connect(self._read_stderr)
        self._process.finished.connect(lambda *_: self._ended())
        self._process.errorOccurred.connect(self._on_error)
        self._process.start(program, arguments)

    def write_line(self, data):
        if self._process.state() != QtCore.QProcess.NotRunning:
            self._process.write(data + b"\n")

    def stop(self):
        """End the process. Both children exit on their own when stdin closes."""
        self._stopping = True
        if self._process.state() == QtCore.QProcess.NotRunning:
            return
        self._process.closeWriteChannel()
        if not self._process.waitForFinished(2000):
            self._process.kill()
            self._process.waitForFinished(1000)

    def _read_stdout(self):
        self._buffer += self._process.readAllStandardOutput().data()
        *lines, self._buffer = self._buffer.split(b"\n")
        for line in lines:
            if line:
                self.line.emit(line)

    def _read_stderr(self):
        self._stderr = (self._stderr + self._process.readAllStandardError().data())[-_STDERR_KEEP:]

    def _on_error(self, error):
        # A crash is also reported by finished(); a failed start is not.
        if error == QtCore.QProcess.FailedToStart:
            self._stderr += self._process.errorString().encode()
            self._ended()

    def _ended(self):
        if not self._stopping:
            self._stopping = True
            self.stopped.emit(self._stderr.decode("utf-8", "replace").strip())
