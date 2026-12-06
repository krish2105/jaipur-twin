# Every target delegates to tasks.py so Windows (python tasks.py <task>) and make stay identical.
PY := $(if $(wildcard .venv/bin/python),.venv/bin/python,python3)

TASKS := install fetch scene scene-check web build synth api eval eval-fast ui-test snapshot deploy-prep deploy-vercel test lint

.PHONY: help $(TASKS)

help:
	@$(PY) tasks.py --list

$(TASKS):
	@$(PY) tasks.py $@
