import { describe, expect, it } from "vitest";
import { extractPromptImages } from "../../client/prompt-images";

describe("extractPromptImages", () => {
  it("treats hasAttachments: true as unrenderable so the prompt falls back to the host", () => {
    expect(extractPromptImages({ type: "user_message", text: "See screenshot", hasAttachments: true })).toEqual({
      uris: [],
      hasUnrenderable: true,
    });
    expect(extractPromptImages({ type: "user_message", text: "Plain prompt", hasAttachments: false })).toEqual({
      uris: [],
      hasUnrenderable: false,
    });
  });

  it("still marks a prompt unrenderable when hasAttachments is true alongside a renderable URI", () => {
    const uri = "data:image/png;base64,AAAA";
    expect(extractPromptImages({ type: "user_message", text: "Image and file", hasAttachments: true, images: [uri] })).toEqual({
      uris: [uri],
      hasUnrenderable: true,
    });
  });

  it("defers daemon-uploaded image metadata that only carries a host filesystem path", () => {
    expect(extractPromptImages({
      type: "user_message",
      text: "Check this",
      images: [{ id: "img-1", fileName: "shot.png", mimeType: "image/png", size: 1024, path: "/tmp/shot.png" }],
    })).toEqual({
      uris: [],
      hasUnrenderable: true,
    });
  });

  it("extracts renderable image URIs without marking them unrenderable", () => {
    const uri = "data:image/png;base64,AAAA";
    expect(extractPromptImages({ type: "user_message", text: "Look", images: [uri] })).toEqual({
      uris: [uri],
      hasUnrenderable: false,
    });
  });
});
