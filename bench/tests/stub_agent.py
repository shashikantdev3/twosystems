"""A stand-in for `claude -p --output-format json` in the harness tests.

It fixes the toy bug in calc.py, then prints one JSON report the way Claude
Code does: a total cost (from STUB_COST), the per-model usage, and two facts
the tests check: whether a Claude Code session variable leaked in, and whether
the arm's setup ran in the arm's own config folder.
"""

import json
import os
import sys
from pathlib import Path

prompt = sys.argv[1]
Path("calc.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
config = Path(os.environ.get("CLAUDE_CONFIG_DIR", "."))
cost = float(os.environ.get("STUB_COST", "0.1"))
print(
    json.dumps(
        {
            "type": "result",
            "total_cost_usd": cost,
            "num_turns": 2,
            "is_error": False,
            "usage": {"input_tokens": 10, "output_tokens": 20},
            "modelUsage": {
                "claude-opus-5-5": {"inputTokens": 10, "outputTokens": 20, "costUSD": cost},
            },
            "leaked": any(k.startswith("CLAUDECODE") for k in os.environ),
            "plugin": (config / "plugin.txt").exists(),
            "prompt": prompt,
        }
    )
)
