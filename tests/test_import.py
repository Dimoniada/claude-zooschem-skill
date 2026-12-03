# Tests for scripts/import_diagram.py on the Mermaid and PlantUML samples in tests/diagrams.
#   python3 tests/test_import.py
import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIAGRAMS = os.path.join(ROOT, "tests", "diagrams")


def run(script, *args):
    p = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", script)] + list(args), capture_output=True, text=True)
    return p.returncode, p.stdout + p.stderr


class Import(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.map = os.path.join(cls.tmp.name, "map")
        shop, payments = os.path.join(DIAGRAMS, "shop.md"), os.path.join(DIAGRAMS, "payments.puml")
        cls.first = run("import_diagram.py", shop, cls.map)[1]
        run("import_diagram.py", payments, cls.map, "--parent", "payments")
        cls.again = run("import_diagram.py", shop, cls.map, "--parent", "orders")[1]
        run("import_diagram.py", shop, cls.map, "--force", "--parent", "orders")
        cls.nodes, cls.edges = {}, []
        for name in ("imported-shop.json", "imported-payments.json"):
            with open(os.path.join(cls.map, name)) as f:
                data = json.load(f)
            cls.nodes.update({d["id"]: d for d in data["nodes"]})
            cls.edges += data["edges"]

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def edge(self, a, b):
        return next((e for e in self.edges if e["from"] == a and e["to"] == b), None)

    def test_the_map_checks_and_builds(self):
        code, out = run("check_model.py", self.map)
        self.assertEqual(code, 0, out)
        self.assertEqual(subprocess.run([sys.executable, os.path.join(ROOT, "build.py"), self.map]).returncode, 0)

    def test_diagrams_without_a_home_wait_and_earlier_imports_stay(self):
        self.assertIn("flowchart — skipped: which component", self.first)
        self.assertIn("--force replaces it", self.again)

    def test_c4_from_both_languages_joins_up(self):
        n = self.nodes
        self.assertEqual((n["customer"]["kind"], n["pay"]["kind"], n["shop"]["kind"]), ("actor", "external", "system"))
        self.assertEqual((n["api"]["parent"], n["api"]["sub"]), ("shop", "Container · Spring Boot"))
        self.assertEqual((n["payments"]["parent"], n["payments"]["kind"]), ("api", "component"))
        self.assertEqual(self.edge("api", "pay")["label"], "Charges")
        self.assertEqual(self.edge("web", "api")["label"], "Calls · JSON/HTTPS")
        self.assertEqual(n["api"]["doc"], "shop.md")

    def test_flowchart(self):
        n = self.nodes
        self.assertEqual([n["orders.checkout." + k]["kind"] for k in "ABCDG"], ["start", "decision", "action", "action", "end"])
        self.assertEqual(self.edge("orders.checkout.B", "orders.checkout.D")["label"], "Yes")
        self.assertEqual(self.edge("orders.checkout.E", "orders.checkout.C")["label"], "no")

    def test_activity(self):
        n, f = self.nodes, "payments.charge-a-card."
        titles = {d["title"]: i for i, d in n.items() if i.startswith(f)}
        self.assertEqual(n[titles["Attempts left?"]]["kind"], "decision")
        self.assertEqual(self.edge(titles["Already paid?"], titles["Attempts left?"])["label"], "no")
        self.assertIsNotNone(self.edge(titles["Wait a second"], titles["Attempts left?"]))
        self.assertEqual(self.edge(titles["Attempts left?"], titles["Mark as failed"])["label"], "no")

    def test_sequences(self):
        self.assertEqual(self.nodes["orders.checkout-calls.calls"]["seq"],
                         ["Customer > Web app: Pay", "Web app > OrderService: checkout(cartId)", "OrderService > OrderService: validate(cart)"])
        self.assertEqual(self.nodes["payments.refund.calls"]["seq"][1], "Payments > PaymentGateway: refund(chargeId)")
        self.assertEqual(self.nodes["payments.refund.calls"]["seq"][3], "Database > Payments: saved")

    def test_states(self):
        n = self.nodes
        self.assertEqual(n["orders.checkout-states.New"]["title"], "Waiting for payment")
        self.assertEqual(self.edge("orders.checkout-states.New", "orders.checkout-states.Paid")["type"], "transition")
        self.assertEqual(n["payments.payment-states.Refunded"]["text"], "money returned")
        self.assertIsNotNone(self.edge("payments.payment-states.init", "payments.payment-states.Pending"))

    def test_classes(self):
        n = self.nodes
        self.assertEqual(n["orders.OrderRepository"]["sub"], "interface")
        self.assertEqual(n["orders.Order"]["attrs"], ["String id", "Status status"])
        self.assertEqual(n["orders.OrderService.checkout"]["title"], "checkout(cartId) Order")
        self.assertEqual(self.edge("orders.JpaOrderRepository", "orders.OrderRepository")["label"], "implements")
        self.assertEqual(self.edge("orders.Order", "orders.LineItem")["type"], "compose")
        self.assertEqual(n["payments.PaymentGateway"]["parent"], "payments")
        self.assertEqual(n["payments.PaymentGateway.charge"]["title"], "charge(amount: Money): Charge")


if __name__ == "__main__":
    unittest.main()
