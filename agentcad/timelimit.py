"""Stops Python code that runs too long in the GUI thread."""

import ctypes
import threading

_RETRY_S = 1


class TimeLimitExceeded(BaseException):
    """Not an Exception, so that a script's own `except Exception` does not swallow it."""


class TimeLimit:
    """Raises TimeLimitExceeded in the code of the `with` block after `seconds`.

    It works between Python instructions: a long call into FreeCAD itself is
    interrupted when it returns.
    """

    def __init__(self, seconds):
        self._seconds = seconds
        self._thread = threading.get_ident()
        self._lock = threading.Lock()
        self._done = threading.Event()

    def __enter__(self):
        threading.Thread(target=self._watch, daemon=True).start()

    def __exit__(self, *_):
        with self._lock:
            self._done.set()
            self._raise(None)

    def _watch(self):
        wait = self._seconds
        while not self._done.wait(wait):
            with self._lock:
                if not self._done.is_set():
                    self._raise(TimeLimitExceeded)
            # A bare `except:` in a loop can swallow it, so keep trying.
            wait = _RETRY_S

    def _raise(self, exception):
        """Raise in the watched thread, or with None withdraw what has not been raised yet."""
        ctypes.pythonapi.PyThreadState_SetAsyncExc(
            ctypes.c_ulong(self._thread), ctypes.py_object(exception) if exception else None
        )
