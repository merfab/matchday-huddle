"""Pytest configuration for backend tests.

- Adds `backend/` to sys.path so `app.py` can resolve its relative imports
  (e.g. `from src.graph import build_graph`) when tests run from the repo root.
- Changes the working directory to `backend/` so relative paths in app.py
  (e.g. `data/bracket.db`) resolve against backend/ rather than the repo root.
"""

import os
import sys

# backend/ directory, resolved relative to this conftest file.
_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

os.chdir(_BACKEND_DIR)
