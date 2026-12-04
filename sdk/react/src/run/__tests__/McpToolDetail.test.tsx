// Pins McpToolDetail's offloaded output, read from a tool use's
// `fullOutput`: an image renders from a freshly minted URL, and text shows
// the result's head (without the offload marker), loads the whole output on
// demand, and offers it as a download when the read was truncated. The
// arguments read as fields, an object argument keeps its own JSON block, and
// mcpArgsAreOneBox says when the fields box is all the view draws.
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Stigmer } from "@stigmer/client";
import { StigmerContext } from "@stigmer/react-core";
import { McpArgsView, McpToolDetail, mcpArgsAreOneBox } from "../McpToolDetail";
import { toolUse, type ToolUseInit } from "./__fixtures__/fold-values";

afterEach(cleanup);

function withStigmer(children: ReactNode, stigmer: Stigmer) {
  return <StigmerContext.Provider value={stigmer}>{children}</StigmerContext.Provider>;
}

function mcpToolUse(fullOutput: ToolUseInit["fullOutput"], result = "") {
  return toolUse({
    id: "tc-1",
    name: "computer_use",
    mcpServerName: "computer-use",
    result,
    fullOutput,
  });
}

describe("McpToolDetail — offloaded output", () => {
  it("renders an offloaded image from a freshly minted URL", async () => {
    const getArtifactDownloadUrl = vi
      .fn()
      .mockResolvedValue({ downloadUrl: "https://fresh/shot.png" });
    const stigmer = {
      run: { getArtifactDownloadUrl, getArtifactContent: vi.fn() },
    } as unknown as Stigmer;

    const ref = {
      storageKey: "artifacts/run_1/toolcalls/tc-1.png",
      isImage: true,
      mimeType: "image/png",
    };

    render(withStigmer(<McpToolDetail toolUse={mcpToolUse(ref)} />, stigmer));

    const img = await screen.findByRole("img");
    expect(img.getAttribute("src")).toBe("https://fresh/shot.png");
    expect(getArtifactDownloadUrl.mock.calls[0][0].storageKey).toBe(
      "artifacts/run_1/toolcalls/tc-1.png",
    );
  });

  it("expands offloaded text on demand via getArtifactContent", async () => {
    const getArtifactContent = vi.fn().mockResolvedValue({
      content: new TextEncoder().encode("THE FULL MCP OUTPUT"),
      contentType: "text/plain",
      truncated: false,
    });
    const stigmer = {
      run: { getArtifactContent, getArtifactDownloadUrl: vi.fn() },
    } as unknown as Stigmer;

    const ref = {
      storageKey: "artifacts/run_1/toolcalls/tc-1.txt",
      isImage: false,
      mimeType: "text/plain",
      sizeBytes: 800_000n,
    };

    render(
      withStigmer(
        <McpToolDetail
          toolUse={mcpToolUse(ref, "preview head…\n\n[output truncated — 800 KB stored]")}
        />,
        stigmer,
      ),
    );

    expect(screen.getByText("preview head…")).toBeTruthy();
    expect(getArtifactContent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText(/View full output/));

    await waitFor(() => expect(screen.getByText("THE FULL MCP OUTPUT")).toBeTruthy());
  });
});

describe("McpToolDetail — truncated offloaded output", () => {
  it("offers the whole output as a download when the content read was truncated", async () => {
    const getArtifactContent = vi.fn().mockResolvedValue({
      content: new TextEncoder().encode("THE FIRST PART"),
      contentType: "text/plain",
      truncated: true,
    });
    const getArtifactDownloadUrl = vi.fn().mockResolvedValue({ downloadUrl: "" });
    const stigmer = { run: { getArtifactContent, getArtifactDownloadUrl } } as unknown as Stigmer;
    const ref = {
      storageKey: "artifacts/run_1/toolcalls/tc-1.txt",
      isImage: false,
      mimeType: "text/plain",
      sizeBytes: 2_000_000n,
    };

    render(withStigmer(<McpToolDetail toolUse={mcpToolUse(ref, "head")} />, stigmer));
    fireEvent.click(screen.getByText(/View full output/));
    fireEvent.click(await screen.findByText(/Output truncated — download full file/));

    await waitFor(() => expect(getArtifactDownloadUrl).toHaveBeenCalledTimes(1));
    expect(getArtifactDownloadUrl.mock.calls[0][0].storageKey).toBe("artifacts/run_1/toolcalls/tc-1.txt");
  });
});

describe("McpToolDetail — inline output", () => {
  it("renders the result inline when nothing was offloaded, and the arguments as a list", () => {
    render(
      <McpToolDetail
        toolUse={toolUse({
          name: "send_message",
          mcpServerName: "acme-slack",
          input: { channel: "general" },
          result: "message sent",
        })}
      />,
    );
    expect(screen.getByText("general")).toBeTruthy();
    expect(screen.getByText("message sent")).toBeTruthy();
  });

  it("reads the call as its fields: the app's own keys, plain values, and a short answer as the last field", () => {
    const { container } = render(
      <McpToolDetail
        toolUse={toolUse({
          name: "search_issues",
          mcpServerName: "linear",
          input: { query: "credit note rounding", team_key: "BILL" },
          result: "no open issue",
        })}
      />,
    );
    const keys = Array.from(container.querySelectorAll("dt")).map((dt) => dt.textContent);
    expect(keys).toEqual(["query", "team_key", "result"]);
    expect(screen.getByText("credit note rounding").className).not.toContain("stg:font-mono");
    expect(screen.queryByText("Arguments")).toBeNull();
    expect(screen.queryByText("linear")).toBeNull();
  });

  it("keeps a long or many-line answer in its own block, not as a field", () => {
    const long = "x".repeat(121);
    const { container } = render(
      <McpToolDetail toolUse={toolUse({ name: "get_doc", mcpServerName: "notion", input: { id: "d1" }, result: long })} />,
    );
    expect(Array.from(container.querySelectorAll("dt")).map((dt) => dt.textContent)).toEqual(["id"]);
    expect(container.textContent).toContain(long);
  });

  it("keeps a structured argument in its own block, under its key", () => {
    render(<McpToolDetail toolUse={toolUse({ name: "create_issue", mcpServerName: "linear", input: { title: "Round once", labels: ["bug", "rounding"] }, result: "" })} />);
    expect(screen.getByText("labels")).toBeTruthy();
    expect(screen.getByText("title")).toBeTruthy();
  });

  it("keeps an object argument as its own JSON block under its key, out of the fields", () => {
    const { container } = render(<McpArgsView args={{ title: "Round once", filter: { team: "BILL" } }} />);
    expect(Array.from(container.querySelectorAll("dt")).map((dt) => dt.textContent)).toEqual(["title"]);

    const block = screen.getByRole("button", { name: "filter" });
    expect(block.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(block);
    expect(container.textContent).toContain('"team": "BILL"');
  });

  it("draws nothing for a call with no fields and no short answer", () => {
    const { container } = render(<McpArgsView args={{}} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("mcpArgsAreOneBox", () => {
  it("is false for a call with no fields and no short answer, which draws no box", () => {
    expect(mcpArgsAreOneBox({})).toBe(false);
  });

  it("is true when the fields, or a short answer alone, make the one box", () => {
    expect(mcpArgsAreOneBox({ query: "rounding", labels: ["bug", "rounding"] })).toBe(true);
    expect(mcpArgsAreOneBox({}, "no open issue")).toBe(true);
  });

  it("is false when an object argument keeps a JSON block beside the box", () => {
    expect(mcpArgsAreOneBox({ title: "Round once", filter: { team: "BILL" } })).toBe(false);
  });
});
