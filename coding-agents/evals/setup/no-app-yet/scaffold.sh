#!/bin/sh
set -e
# The bank's runner puts stigmer-bank-fixture on PATH: before every try it puts back
# the fixture, and with --project=empty leaves this folder an empty git folder, the
# project this case starts from.
if command -v stigmer-bank-fixture >/dev/null 2>&1; then stigmer-bank-fixture --project=empty; fi
