#!/bin/bash
# Calculates test coverage inside an isolated Docker container
set -e
echo "Calculating test coverage in Docker container..."
docker run --rm -v "$(pwd):/app" -w /app python:3.10-slim bash -c "pip install -q -r api/requirements.txt pytest pytest-cov httpx && pytest --cov=api --cov-report=term-missing tests/ api/tests/test_api_minimal_yaml.py"
