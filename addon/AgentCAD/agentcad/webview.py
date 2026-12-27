"""The chat's web view: a WebKitGTK window that FreeCAD embeds in a dock.

Runs as its own process under the system Python, because FreeCAD's Qt has no
browser engine. It prints its X11 window id, then relays JSON lines: stdin goes
to the page, and messages from the page go to stdout.
"""

import json
import mimetypes
import os
import sys
import threading

import gi

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2  # noqa: E402

from xfocus import XFocus  # noqa: E402

SCHEME = "agentcad"


class WebView:
    def __init__(self, web_dir):
        self.web_dir = os.path.realpath(web_dir)
        self.page_ready = False
        self.waiting = []

        context = WebKit2.WebContext.new_ephemeral()
        context.register_uri_scheme(SCHEME, self.serve)
        security = context.get_security_manager()
        security.register_uri_scheme_as_secure(SCHEME)
        security.register_uri_scheme_as_cors_enabled(SCHEME)

        self.view = WebKit2.WebView.new_with_context(context)
        manager = self.view.get_user_content_manager()
        manager.register_script_message_handler("host")
        manager.connect("script-message-received::host", self.on_page_message)
        self.view.connect("decide-policy", self.on_decide_policy)
        self.view.connect("context-menu", lambda *_: True)
        self.view.connect("button-press-event", self.on_button_press)

        # A plug has no window manager to wait for, so it keeps painting inside FreeCAD's window.
        self.plug = Gtk.Plug.new(0)
        self.plug.connect("destroy", Gtk.main_quit)
        self.plug.add(self.view)
        self.plug.show_all()
        self.focus = XFocus(self.plug.get_id(), self.on_focus_change)
        GLib.io_add_watch(self.focus.fd, GLib.PRIORITY_DEFAULT, GLib.IOCondition.IN, self.on_focus_readable)
        self.write({"type": "window", "id": self.plug.get_id()})
        self.view.load_uri(f"{SCHEME}://app/index.html")

    def on_button_press(self, _view, event):
        self.focus.take(event.time)
        return False

    def on_focus_readable(self, *_):
        self.focus.read()
        return GLib.SOURCE_CONTINUE

    def on_focus_change(self, focused):
        """Make the page active or inactive, which decides whether it shows a caret.

        A plug expects XEMBED messages for this, which Qt does not send, so it is
        handled the way a normal window handles a focus event.
        """
        event = Gdk.EventFocus()
        event.type = Gdk.EventType.FOCUS_CHANGE
        event.window = self.plug.get_window()
        event.in_ = focused
        if focused:
            self.view.grab_focus()
            Gtk.Window.do_focus_in_event(self.plug, event)
        else:
            Gtk.Window.do_focus_out_event(self.plug, event)

    @staticmethod
    def write(record):
        sys.stdout.write(json.dumps(record) + "\n")
        sys.stdout.flush()

    def serve(self, request):
        path = os.path.realpath(os.path.join(self.web_dir, request.get_path().lstrip("/")))
        if not path.startswith(self.web_dir + os.sep) or not os.path.isfile(path):
            request.finish_error(GLib.Error.new_literal(Gio.io_error_quark(), "Not found", Gio.IOErrorEnum.NOT_FOUND))
            return
        with open(path, "rb") as file:
            data = file.read()
        stream = Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(data))
        request.finish(stream, len(data), mimetypes.guess_type(path)[0] or "application/octet-stream")

    def on_decide_policy(self, _view, decision, kind):
        """Keep the view on the chat; links the user clicks open in the browser."""
        if kind not in (WebKit2.PolicyDecisionType.NAVIGATION_ACTION, WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION):
            return False
        action = decision.get_navigation_action()
        uri = action.get_request().get_uri()
        if uri.startswith(f"{SCHEME}://app/"):
            return False
        decision.ignore()
        if action.is_user_gesture() and uri.startswith(("https://", "http://")):
            Gio.AppInfo.launch_default_for_uri(uri, None)
        return True

    def on_page_message(self, _manager, result):
        record = json.loads(result.get_js_value().to_string())
        if record["type"] == "ready":
            self.page_ready = True
            for line in self.waiting:
                self.deliver(line)
            self.waiting.clear()
        self.write(record)

    def deliver(self, line):
        """Hand one JSON line to the page. JSON is valid JavaScript, so it is passed as an expression."""
        if self.page_ready:
            self.view.evaluate_javascript(f"window.agentcad.receive({line})", -1, None, None, None, None)
        else:
            self.waiting.append(line)
        return GLib.SOURCE_REMOVE


def read_stdin(web_view):
    for raw in sys.stdin.buffer:
        GLib.idle_add(web_view.deliver, raw.decode("utf-8").rstrip("\n"))
    GLib.idle_add(Gtk.main_quit)


if __name__ == "__main__":
    chat = WebView(sys.argv[1])
    threading.Thread(target=read_stdin, args=(chat,), daemon=True).start()
    Gtk.main()
