import importlib.util
import pathlib
import time
import unittest

path = pathlib.Path(__file__).parent.parent / "addon/AgentCAD/agentcad/timelimit.py"
spec = importlib.util.spec_from_file_location("timelimit", path)
timelimit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(timelimit)


class TimeLimitTest(unittest.TestCase):
    def test_stops_an_endless_loop(self):
        with self.assertRaises(timelimit.TimeLimitExceeded):
            with timelimit.TimeLimit(0.1):
                while True:
                    pass

    def test_stops_a_loop_that_swallows_exceptions(self):
        with self.assertRaises(timelimit.TimeLimitExceeded):
            with timelimit.TimeLimit(0.1):
                while True:
                    try:
                        time.sleep(0.001)
                    except Exception:
                        pass

    def test_leaves_code_that_finishes_alone(self):
        for _ in range(200):
            with timelimit.TimeLimit(0.05):
                pass
        end = time.monotonic() + 0.2
        while time.monotonic() < end:
            pass


if __name__ == "__main__":
    unittest.main()
