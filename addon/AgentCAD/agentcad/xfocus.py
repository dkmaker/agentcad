"""Keyboard focus of an embedded X11 window.

Window managers give the keyboard to FreeCAD's window, never to one embedded in
it, and GDK does not report every focus change of an embedded window. This takes
the focus and watches it through its own X connection.
"""

import ctypes
import time

FOCUS_IN = 9
FOCUS_CHANGE_MASK = 1 << 21
REVERT_TO_PARENT = 2
CURRENT_TIME = 0
# Details that do not move the focus into or out of the window: it moved to or from a
# child, or only the pointer decides where keys go.
IGNORED_DETAILS = (2, 5)
# A click that also activates FreeCAD's window makes the window manager give that window
# the keyboard just after the click, so the focus is taken back within this time.
RETAKE_S = 0.5


class _FocusEvent(ctypes.Structure):
    _fields_ = [
        ("type", ctypes.c_int),
        ("serial", ctypes.c_ulong),
        ("send_event", ctypes.c_int),
        ("display", ctypes.c_void_p),
        ("window", ctypes.c_ulong),
        ("mode", ctypes.c_int),
        ("detail", ctypes.c_int),
    ]


class _Event(ctypes.Union):
    _fields_ = [("focus", _FocusEvent), ("pad", ctypes.c_long * 24)]


class XFocus:
    def __init__(self, window, on_change):
        """Watch `window`; `on_change(focused)` is called from `read()`."""
        self._window = window
        self._on_change = on_change
        self._taken_at = float("-inf")
        self._x = ctypes.CDLL("libX11.so.6")
        self._x.XOpenDisplay.restype = ctypes.c_void_p
        self._x.XSelectInput.argtypes = (ctypes.c_void_p, ctypes.c_ulong, ctypes.c_long)
        self._x.XSetInputFocus.argtypes = (ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong)
        self._x.XNextEvent.argtypes = (ctypes.c_void_p, ctypes.POINTER(_Event))
        for name in ("XConnectionNumber", "XPending", "XFlush"):
            getattr(self._x, name).argtypes = (ctypes.c_void_p,)
        self._display = self._x.XOpenDisplay(None)
        if not self._display:
            raise RuntimeError("Cannot open the X display")
        self.fd = self._x.XConnectionNumber(self._display)
        self._x.XSelectInput(self._display, window, FOCUS_CHANGE_MASK)
        self._x.XFlush(self._display)

    def take(self, event_time):
        """Take the keyboard for a click at `event_time` (X server time)."""
        self._taken_at = time.monotonic()
        self._set(event_time)
        self.read()

    def _set(self, event_time):
        self._x.XSetInputFocus(self._display, self._window, REVERT_TO_PARENT, event_time)
        self._x.XFlush(self._display)

    def read(self):
        """Handle the events that have arrived. Call it when `fd` is readable."""
        event = _Event()
        while self._x.XPending(self._display):
            self._x.XNextEvent(self._display, ctypes.byref(event))
            if event.focus.detail in IGNORED_DETAILS:
                continue
            focused = event.focus.type == FOCUS_IN
            if not focused and time.monotonic() - self._taken_at < RETAKE_S:
                self._taken_at = float("-inf")
                self._set(CURRENT_TIME)
            self._on_change(focused)
