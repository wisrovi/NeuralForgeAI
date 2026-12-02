#!/bin/bash
# Runs pytest inside an isolated Docker container with full API dependencies
set -e
echo "Running tests in Docker container..."
docker run --rm -v "$(pwd):/app" -w /app python:3.10-slim bash -c "pip install -q -r api/requirements.txt pytest httpx && pytest -v tests/ api/tests/test_api_minimal_yaml.py"
