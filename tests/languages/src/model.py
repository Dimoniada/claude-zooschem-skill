"""Module doc.

def not_a_function(): this is inside a docstring
"""


class Model:
    """Class doc."""

    def __init__(self, path):
        self.path = path

    async def load(self):
        return None

    class Node:
        def walk(self):
            def visit(n):  # nested function
                return n
            return visit


def build(map_dir):
    return Model(map_dir)
