---
name: "python-bytecode-dis"
description: "Disassemble Python bytecode (functions, modules, .pyc files) with the standard-library dis module. Use when a question is about what Python code actually compiles to or executes, not just what the source says."
---

# Python bytecode disassembly (dis)

Use this skill when a claim needs to be checked against compiled Python
bytecode rather than source text alone: confirming what an optimizer did,
explaining why two seemingly-identical functions behave differently,
inspecting a `.pyc` with no matching `.py`, or walking through the exact
instruction sequence CPython executes.

For analysis of shipped artifacts in other languages/formats (binaries,
Electron/JS apps, APKs, firmware, etc.), use the `reverse-engineer-anything`
skill instead; its `inspect_python_pyc` tool covers `.pyc` metadata but does
not perform instruction-level disassembly the way this skill does.

## Workflow

1. Identify the target: a live function/module object, a `.py` source file,
   or a standalone `.pyc` file.
2. Disassemble with the standard library — no third-party dependency needed:

```python
import dis

# A function or module already imported in-process
dis.dis(target)

# Source file: compile first, then disassemble
import py_compile, importlib.util
code = compile(open("module.py").read(), "module.py", "exec")
dis.dis(code)

# A bare .pyc file (no matching source needed)
import marshal, importlib.util
with open("module.pyc", "rb") as f:
    f.read(16)  # skip the magic number + bitfield + timestamp/hash
    code = marshal.load(f)
dis.dis(code)
```

3. For structured output instead of the printed listing, use
   `dis.get_instructions(code)`, which yields `Instruction` namedtuples
   (`opname`, `opcode`, `arg`, `argval`, `offset`, `starts_line`, `is_jump_target`).
4. Report findings as actual opcodes and offsets observed in the
   disassembly, not inferred from source — flag outright where behavior is
   version-dependent (bytecode layout changes across CPython minor
   versions, so disassemble with the same interpreter version the target
   actually runs on).
