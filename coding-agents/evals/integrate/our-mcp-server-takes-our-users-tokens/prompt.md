---
tags: [integrate]
max_turns: 15
allowed_tools: [Skill, Read, Grep, Glob, Bash, WebFetch, WebSearch, mcp__plugin_stigmer_stigmer]
---

We embedded the Stigmer chat in our React app and our users are already logged in to it. Our own MCP server only accepts our users' access tokens (it acts as whoever calls it), but the chat now shows "Sign in to acme-tools" and that login can't work for us. How do I make the agent call our server as the logged-in user without a second sign-in?
