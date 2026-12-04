# Contributing to Stigmer

Thank you for your interest in contributing to Stigmer! This document provides guidelines for contributing to the project.

## Code of Conduct

This project follows the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md). By participating, you agree to uphold this code.

## Getting Started

### Development Setup

**Prerequisites**:
- Node.js 22 (22.19 or newer) or Node.js 24 or newer (server, runner, CLI, web console)
- Go 1.25 or later (Go SDK, codegen tools, integration harnesses)
- `buf` CLI tool

**Clone and build**:

```bash
git clone https://github.com/stigmer/stigmer.git
cd stigmer
make setup     # Install Go dependencies and git hooks
npm install    # Install Node.js dependencies (web console + proto stubs)
make local     # Build the local server and runner (the CLI runs from @stigmer/cli)
make test      # Run tests
```

**Development workflow**:

```bash
# Rebuild the local server and runner after backend changes
make local

# Run the CLI from source (resolves the local server and runner builds automatically)
npm start -w @stigmer/cli -- up
```

### Project Structure

```
stigmer/
├── apis/                          # Protobuf definitions and generated stubs
├── backend/
│   ├── libs/                      # Shared libraries (TypeScript)
│   └── services/
│       ├── stigmer-server/        # Main gRPC server (TypeScript)
│       └── runner/                # Unified TypeScript runner (agent sessions)
│           └── src/harness/README.md  # Adding a harness: start here
├── client-apps/
│   ├── cli/                       # TypeScript CLI (stigmer command)
│   └── web/                       # Next.js web console
├── sdk/go/                        # Go SDK
├── mcp-server/                    # MCP server
└── docs/                          # Documentation
```

### Running Tests

```bash
# Run all tests
make test
```

Coverage is measured in the gate: a line your change adds must run under a test, and each package keeps its coverage floor. [`test/README.md`](test/README.md#the-rules-every-test-keeps) has the rules, and the command that shows a refusal before you push.

### Code Generation

Protocol Buffer definitions are in `apis/`. After modifying protos:

```bash
make protos
```

This generates Go, Java, Python, and TypeScript stubs from `.proto` files.

## How to Contribute

### Reporting Bugs

A security vulnerability is never reported in a public issue: report it
privately, as [`SECURITY.md`](SECURITY.md) describes.

**Before submitting**:
- Search existing issues to avoid duplicates
- Test against the latest `main` branch
- Gather logs and reproduction steps

**Include in your report**:
- Stigmer version (`stigmer version`)
- Operating system and version
- Complete error messages and stack traces
- Minimal reproduction steps
- Expected vs. actual behavior

### Suggesting Features

Feature requests are welcome! Please include:
- Clear use case (what problem does this solve?)
- Proposed API or user experience
- Examples of how it would work
- Alternative solutions you considered

### Pull Requests

**General workflow**:

1. **Fork and branch**
   ```bash
   git checkout -b feature/my-feature
   ```

2. **Make changes**
   - Write tests for new functionality
   - Update documentation
   - Follow code style guidelines (below)

3. **Run checks**
   ```bash
   make lint      # Run linters
   make test      # Run tests
   make build     # Ensure it builds
   ```

4. **Commit with clear messages**
   ```bash
   git commit -m "feat: add secret rotation for local backend"
   ```

   Follow [Conventional Commits](https://www.conventionalcommits.org/):
   - `feat:` New feature
   - `fix:` Bug fix
   - `docs:` Documentation changes
   - `test:` Test additions or fixes
   - `refactor:` Code refactoring
   - `chore:` Build or tooling changes

5. **Push and create PR**
   ```bash
   git push origin feature/my-feature
   ```

   Open a pull request on GitHub with:
   - Clear title and description
   - Reference related issues
   - Screenshots/examples if applicable

### PR Review Process

1. **Automated checks** run on all PRs. `Gate` (every lane your change needs: tests, linting, build) and `Test integrity` are required, and so is `Review verdict` whenever the ruleset on `main` lists it; CodeQL's high-severity security alerts and errors also block a merge. Your tests must keep the rules in [`test/README.md`](test/README.md#the-rules-every-test-keeps): `Gate` refuses a line your change adds that no test runs, and a removed, skipped or quarantined test, or a lowered coverage floor, is declared in the PR body, as that section shows.
2. **Review** (usually within 2-3 business days), when one is needed: [the review brief](.agents/skills/review-pull-request/SKILL.md) has when. The review verdict is a comment, posted by an account with write access, for a reviewer who did not write the PR, and bound to the change and the declarations it read; a push that changes the change, or an edited declaration, needs a new verdict.
3. **Address feedback** if requested
4. **Merge** once the required checks pass. While the ruleset has a merge queue, the queue runs `Gate` and the tree rules of `Test integrity` again on the exact commit it lands, and merges only when they pass; without one, a PR lands on the checks of its own head, and `main` is not re-tested before it lands. The verdict and the change rules are read on the PR itself.

### Working with coding agents

The repository carries its own guidance for coding agents (Cursor, Codex and similar): `AGENTS.md` at the root is the always-on guide, each package with binding conventions has its own `AGENTS.md`, and repeatable procedures live as skills under `.agents/skills/`. `.agents/README.md` explains how the pieces load and how to add to them. If you change a package's entry points or commands, update its guide in the same PR; `make agents-check` verifies that every path the guidance cites still exists.

## Code Style

### Go

**Follow standard Go conventions**:
- `gofmt` for formatting (enforced by CI)
- Clear, descriptive variable names
- Comments for exported functions and types
- Error handling with wrapped errors

**Example**:

```go
// CreateSession creates a new session with an agent in the backend.
// Returns an error if the agent is not found.
func (b *Backend) CreateSession(ctx context.Context, req *pb.CreateSessionRequest) (*pb.Session, error) {
    if req.AgentId == "" {
        return nil, errors.New("agent_id is required")
    }
    
    // Implementation...
    
    return session, nil
}
```

### Python (applies to `sdk/python`)

**Follow PEP 8**:
- Type hints for function signatures
- Docstrings for classes and functions

**Example**:

```python
def create_session(agent_id: str, inputs: dict[str, str]) -> Session:
    """Create a new session with an agent.
    
    Args:
        agent_id: Unique identifier for the agent
        inputs: Key-value pairs for the session's inputs
        
    Returns:
        The created session object
        
    Raises:
        ValueError: If agent_id is empty
    """
    if not agent_id:
        raise ValueError("agent_id is required")
    
    # Implementation...
    
    return session
```

### Protobuf

- Use `buf` for linting and formatting
- Include comments for all messages and fields
- Follow [Buf style guide](https://buf.build/docs/best-practices/style-guide)

## Testing Guidelines

### Unit Tests

**Required for**:
- All new backend functionality
- SDK methods
- Agent execution logic

**Example**:

```go
func TestCreateSession(t *testing.T) {
    backend := setupTestBackend(t)
    
    req := &pb.CreateSessionRequest{
        AgentId: "agt-test-123",
        Inputs: map[string]string{"key": "value"},
    }
    
    session, err := backend.CreateSession(context.Background(), req)
    assert.NoError(t, err)
    assert.NotEmpty(t, session.Id)
    assert.Equal(t, "agt-test-123", session.AgentId)
}
```

### Integration Tests

Integration tests live in `tests/integration/`. They test complete flows:

```go
func TestLocalBackendEndToEnd(t *testing.T) {
    // Initialize local backend
    backend := setupLocalBackend(t)
    
    // Create agent
    agent := createTestAgent(t, backend)
    
    // Execute
    run := executeAgent(t, backend, agent.Id)
    
    // Verify results
    assert.Equal(t, pb.ExecutionStatus_COMPLETED, run.Status)
}
```

### Test Helpers

Use shared test utilities in `internal/testutil/`:

```go
import "github.com/stigmer/stigmer/internal/testutil"

func TestSomething(t *testing.T) {
    db := testutil.NewTestDB(t)           // Auto-cleanup BadgerDB
    backend := testutil.NewTestBackend(t) // Mock backend
    // ...
}
```

## Documentation

### Updating Docs

Documentation lives in `docs/`:

```
docs/
├── architecture/        # System design and architecture
├── getting-started/     # Tutorials and guides
└── api/                 # API reference
```

**When to update**:
- New features require getting-started guides
- API changes need reference doc updates
- Architecture changes need design documentation

**Style**:
- Clear, concise writing
- Code examples that work
- Screenshots for UI-related changes

### API Documentation

Generated from Protobuf comments:

```protobuf
// CreateSession creates a new session with an agent.
// The agent must exist in the backend.
rpc CreateSession(CreateSessionRequest) returns (Session);
```

Appears in generated docs automatically.

## Release Process

Maintainers handle releases, but here's the process:

1. Version bump in `VERSION` file
2. Update `CHANGELOG.md`
3. Tag release: `git tag v1.2.3`
4. Push tag: `git push origin v1.2.3`
5. CI builds and publishes binaries

## Getting Help

**Questions?**
- **Discord**: [Join the Stigmer Community](https://discord.com/invite/EtANnfsJ8B)
- **GitHub Issues**: [Ask a question](https://github.com/stigmer/stigmer/issues)
- **Email**: contributors@stigmer.ai

## Recognition

Any help that makes Stigmer better is named, with your yes. When your pull
request merges or your report is fixed, a maintainer asks you once, on that
thread, whether we may name you. A yes means:

- your line in [CONTRIBUTORS.md](CONTRIBUTORS.md), whatever the help: code,
  docs, a bug found, a test task finished, a self-hosted install, an idea;
- a thank-you by name in the notes of the release that ships your work,
  including "found by" for a bug you reported.

A security report is credited in its advisory, published with the fix
([SECURITY.md](SECURITY.md)). For substantial work, ask
[@whysosuresh](https://github.com/whysosuresh) for a LinkedIn recommendation.

## License

Contributions outside the `ee/` directory are licensed under the Apache
License 2.0. The `ee/` directory is under the Stigmer Enterprise License (see
`ee/LICENSE`): by contributing to it, you license your contribution to
Stigmer, Inc. under the Apache License 2.0 and agree that Stigmer, Inc. may
distribute it under the Stigmer Enterprise License or any later version of
it. You keep the copyright in your contribution.

---

**Thank you for making Stigmer better!** 🚀
