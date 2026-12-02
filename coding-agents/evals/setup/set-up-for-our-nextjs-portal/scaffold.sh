#!/bin/sh
set -e
# The bank's runner puts stigmer-bank-fixture on PATH: before every try it puts back
# the fixture, and with --project=ledgerly lays out the project this case starts
# from in this folder: Ledgerly, a Next.js invoicing app with its own sign-in and
# its own tool server on the bank's stage.
if command -v stigmer-bank-fixture >/dev/null 2>&1; then stigmer-bank-fixture --project=ledgerly; fi
